// Persistent preview and still queue: crash/restart recovery, strict owner-before-agent QoS
// ordering across live and recovered items, hold re-checking on recovery, and clean row deletion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp, { execFile } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { tmpDir, startTestDaemon, request, board, forged, ownerPost, tool, mint } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const run = promisify(execFile);
const ff = (args) => run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26, encoding: 'buffer' });
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

async function makeClip(file, color, dur = 4) {
  await ff([
    '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:r=25:d=${dur}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${dur}`,
    ...H264, '-c:a', 'aac', '-shortest', file,
  ]);
}

async function colourAt(file, t) {
  const { stdout } = await ff(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [...stdout.subarray(0, 3)];
}

async function registerClips(d, footageDir, names) {
  d.store.createProject(DAEMON, { id: 'film' });
  d.store.addFolder(DAEMON, 'film', { path: footageDir });
  const env = extractorActor('probe', 'ffprobe', 'test');
  const ids = {};
  for (const name of names) {
    const file = path.join(footageDir, name);
    const info = await inspect(file);
    ids[name] = info.hash;
    d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
    d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false });
  }
  return ids;
}

test('persistent preview queue resumes unfinished work after daemon restart without re-rendering ready items, preserves strict owner-before-agent QoS, and cleans up completed rows', async () => {
  const dir = tmpDir('preview-queue-persist');
  const footage = path.join(dir, 'footage');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(footage, { recursive: true });
  await makeClip(path.join(footage, 'red.mp4'), 'red', 4);
  await makeClip(path.join(footage, 'blue.mp4'), 'blue', 4);
  await makeClip(path.join(footage, 'green.mp4'), 'green', 4);

  // Phase 1: start daemon with agent renders load-gated (-1) so agent items stay unfinished in SQLite,
  // plus render one owner item to completion, and also persist an unfinished owner item via SIGSTOP.
  let d = await startTestDaemon('pq-1', { dataDir, loadLimit: -1, pollMs: 25, fcpWatch: false });
  let ids;
  let readyOwner;
  let pendingAgent1;
  let pendingAgent2;
  let pendingOwner;
  let pendingStillReq;

  const origSpawn = cp.spawn;
  const pausedChildren = [];
  let pauseNextMp4 = false;
  let pauseNextStill = false;
  const startedOutputs = [];

  cp.spawn = (cmd, args, ...rest) => {
    const child = origSpawn(cmd, args, ...rest);
    if (Array.isArray(args)) {
      const out = args.at(-1);
      if (typeof out === 'string' && out.endsWith('.mp4')) {
        startedOutputs.push(out);
        if (pauseNextMp4) {
          child.kill('SIGSTOP');
          pausedChildren.push(child);
        }
      }
      if (args.includes('image2') && pauseNextStill) {
        child.kill('SIGSTOP');
        pausedChildren.push(child);
      }
    }
    return child;
  };
  syncBuiltinESMExports();

  try {
    ids = await registerClips(d, footage, ['red.mp4', 'blue.mp4', 'green.mp4']);
    const lane = await mint(d, 'worker', ['read']);

    // 1. Render one owner preview to completion first.
    const rReady = await request(`http://127.0.0.1:${d.port}/api/board/preview`, {
      method: 'POST', headers: board(d),
      body: { project: 'film', recipe: 'range', of: { asset: ids['red.mp4'], in: 0, out: 1 } },
    });
    assert.equal(rReady.status, 201, rReady.text);
    readyOwner = rReady.json.id;
    const t0 = Date.now();
    while (d.previews.lookup({ project: 'film', recipe: 'range', of: { asset: ids['red.mp4'], in: 0, out: 1 } }, { owner: true }).status !== 'ready' && Date.now() - t0 < 30000) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(d.previews.lookup({ project: 'film', recipe: 'range', of: { asset: ids['red.mp4'], in: 0, out: 1 } }, { owner: true }).status, 'ready');
    // Completed item must already be deleted from preview_queue.
    assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM preview_queue WHERE preview_id = ?").get(readyOwner).n, 0);

    // 2. Queue two agent previews (loadLimit: -1 holds them unfinished) BEFORE queueing an owner preview!
    const a1 = await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 0, out: 1 } });
    const a2 = await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['blue.mp4'], in: 1, out: 2 } });
    assert.equal(a1.status, 200, a1.text);
    assert.equal(a2.status, 200, a2.text);
    pendingAgent1 = a1.json.id;
    pendingAgent2 = a2.json.id;

    // 3. Pause ffmpeg so an owner preview and a still stay unfinished when daemon stops.
    pauseNextMp4 = true;
    pauseNextStill = true;
    const o1 = await request(`http://127.0.0.1:${d.port}/api/board/preview`, {
      method: 'POST', headers: board(d),
      body: { project: 'film', recipe: 'range', of: { asset: ids['green.mp4'], in: 0, out: 1 } },
    });
    assert.equal(o1.status, 201, o1.text);
    pendingOwner = o1.json.id;

    pendingStillReq = { project: 'film', recipe: 'range', of: { asset: ids['green.mp4'], in: 0.5, out: 2 } };
    const stResp = await request(`http://127.0.0.1:${d.port}/api/board/stills`, {
      method: 'POST', headers: board(d),
      body: { stills: [pendingStillReq] },
    });
    assert.equal(stResp.status, 200, stResp.text);
    assert.equal(stResp.json.stills[0].status, 'pending');

    // Verify all unfinished rows are persisted in preview_queue, while chain and rebuildViews remain clean.
    const rowsBefore = d.store.listPreviewQueue();
    assert.ok(rowsBefore.some((r) => r.kind === 'preview' && r.preview_id === pendingOwner && r.qos === 'owner'), 'owner preview persisted');
    assert.ok(rowsBefore.some((r) => r.kind === 'preview' && r.preview_id === pendingAgent1 && r.qos === 'agent'), 'agent1 persisted');
    assert.ok(rowsBefore.some((r) => r.kind === 'preview' && r.preview_id === pendingAgent2 && r.qos === 'agent'), 'agent2 persisted');
    assert.ok(rowsBefore.some((r) => r.kind === 'still' && r.qos === 'owner'), 'still persisted');
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);

    // Resume paused children only as daemon stops so SIGTERM can terminate them cleanly.
    pauseNextMp4 = false;
    pauseNextStill = false;
    const stopPromise = d.stop();
    for (const c of pausedChildren.splice(0)) { try { c.kill('SIGCONT'); } catch { /* gone */ } }
    await stopPromise;

    // Phase 2: restart daemon on the same dataDir with normal loadLimit so recovered items run.
    startedOutputs.length = 0;
    d = await startTestDaemon('pq-2', { dataDir, loadLimit: 1000, pollMs: 25, fcpWatch: false });
    await d.previews.idle();

    // Every unfinished preview AND still finished ready after recovery!
    assert.equal(d.previews.status(pendingOwner).status, 'ready', 'recovered owner preview ready');
    assert.equal(d.previews.status(pendingAgent1).status, 'ready', 'recovered agent1 preview ready');
    assert.equal(d.previews.status(pendingAgent2).status, 'ready', 'recovered agent2 preview ready');
    assert.equal(d.previews.status(readyOwner).status, 'ready', 'already-ready owner preview still ready');

    // Already-ready preview MUST NOT be re-rendered; only the 3 unfinished previews rendered!
    assert.equal(d.previews.state.renders, 3, `expected exactly 3 recovered preview renders, got ${d.previews.state.renders}`);

    // Strict QoS order: the recovered owner preview MUST have started strictly BEFORE BOTH agent previews!
    const ownerKey = d.previews.get(pendingOwner).key;
    const agent1Key = d.previews.get(pendingAgent1).key;
    const agent2Key = d.previews.get(pendingAgent2).key;
    const idxOwner = startedOutputs.findIndex((p) => p.includes(ownerKey));
    const idxA1 = startedOutputs.findIndex((p) => p.includes(agent1Key));
    const idxA2 = startedOutputs.findIndex((p) => p.includes(agent2Key));
    assert.ok(idxOwner >= 0 && idxA1 >= 0 && idxA2 >= 0, `startedOutputs: ${JSON.stringify(startedOutputs)}`);
    assert.ok(idxOwner < idxA1 && idxOwner < idxA2, `owner (${idxOwner}) must start strictly ahead of agent1 (${idxA1}) and agent2 (${idxA2})`);

    // Recovered still is ready warm without re-rendering!
    const stillCountBefore = d.previews.stills.made;
    const stAfter = await request(`http://127.0.0.1:${d.port}/api/board/stills`, {
      method: 'POST', headers: board(d),
      body: { stills: [pendingStillReq] },
    });
    assert.equal(stAfter.json.stills[0].status, 'ready');
    assert.equal(d.previews.stills.made, stillCountBefore, 'recovered still was already rendered during recovery');

    // Completed rows MUST be deleted cleanly so preview_queue is empty (never grows unboundedly).
    assert.equal(d.store.listPreviewQueue().length, 0, 'preview_queue empty after completion');
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    pauseNextMp4 = false;
    pauseNextStill = false;
    for (const c of pausedChildren.splice(0)) { try { c.kill('SIGCONT'); } catch { /* gone */ } }
    cp.spawn = origSpawn;
    syncBuiltinESMExports();
    await d?.stop();
  }
});

test('recovery re-checks holds added before restart so held previews render black and held stills are never rendered', async () => {
  const dir = tmpDir('preview-queue-holds');
  const footage = path.join(dir, 'footage');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(footage, { recursive: true });
  await makeClip(path.join(footage, 'secret.mp4'), 'red', 4);
  await makeClip(path.join(footage, 'partial.mp4'), 'blue', 4);

  let d = await startTestDaemon('pq-hold-1', { dataDir, loadLimit: -1, pollMs: 25, fcpWatch: false });
  const origSpawn = cp.spawn;
  const pausedChildren = [];
  let pauseStills = false;

  cp.spawn = (cmd, args, ...rest) => {
    const child = origSpawn(cmd, args, ...rest);
    if (Array.isArray(args) && args.includes('image2') && pauseStills) {
      child.kill('SIGSTOP');
      pausedChildren.push(child);
    }
    return child;
  };
  syncBuiltinESMExports();

  let ids;
  let heldPreviewId;
  let partialPreviewId;
  let secretStillReq;
  try {
    ids = await registerClips(d, footage, ['secret.mp4', 'partial.mp4']);
    const lane = await mint(d, 'worker', ['read']);

    // Queue agent previews while load-gated (-1) so they remain unfinished in SQLite.
    const p1 = await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['secret.mp4'], in: 0, out: 2 } });
    const p2 = await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['partial.mp4'], in: 0, out: 2 } });
    heldPreviewId = p1.json.id;
    partialPreviewId = p2.json.id;

    // Queue an unfinished still of secret.mp4 while paused.
    pauseStills = true;
    secretStillReq = { project: 'film', recipe: 'range', of: { asset: ids['secret.mp4'], in: 0, out: 2 } };
    const st = await request(`http://127.0.0.1:${d.port}/api/board/stills`, {
      method: 'POST', headers: board(d),
      body: { stills: [secretStillReq] },
    });
    assert.equal(st.json.stills[0].status, 'pending');

    // Now BEFORE restart, owner puts a whole hold on secret.mp4 and a partial hold [0, 1] on partial.mp4!
    assert.equal((await ownerPost(d, 'hold', { asset: ids['secret.mp4'], hold: true })).status, 201);
    assert.equal((await ownerPost(d, 'hold', { asset: ids['partial.mp4'], hold: [[0, 1]] })).status, 201);

    pauseStills = false;
    const stopPromise = d.stop();
    for (const c of pausedChildren.splice(0)) { try { c.kill('SIGCONT'); } catch { /* gone */ } }
    await stopPromise;

    // Restart with normal loadLimit: recovery MUST re-check holds!
    d = await startTestDaemon('pq-hold-2', { dataDir, loadLimit: 1000, pollMs: 25, fcpWatch: false });
    await d.previews.idle();

    // 1. Wholly held secret.mp4 preview: MUST be black (not red)!
    const heldFile = d.previews.status(heldPreviewId).file;
    assert.ok(heldFile, 'held preview rendered black fallback');
    const heldRgb = await colourAt(heldFile, 1);
    assert.ok(Math.max(...heldRgb) < 40, `held preview must be black, got rgb=${heldRgb}`);

    // 2. Partially held partial.mp4 preview: t=0.5 (held) MUST be black, t=1.5 (unheld) MUST be blue!
    const partFile = d.previews.status(partialPreviewId).file;
    const partHeldRgb = await colourAt(partFile, 0.5);
    const partOpenRgb = await colourAt(partFile, 1.5);
    assert.ok(Math.max(...partHeldRgb) < 40, `partial held range must be black, got rgb=${partHeldRgb}`);
    assert.ok(partOpenRgb[2] > 180 && partOpenRgb[0] < 60, `unheld range must be blue, got rgb=${partOpenRgb}`);

    // 3. Wholly held secret.mp4 still: MUST NOT exist on disk and MUST report status: none, why: held!
    assert.equal(d.previews.stills.made, 0, 'held still must never be rendered on recovery');
    const stCheck = await request(`http://127.0.0.1:${d.port}/api/board/stills`, {
      method: 'POST', headers: board(d),
      body: { stills: [secretStillReq] },
    });
    assert.deepEqual(stCheck.json.stills[0], { id: stCheck.json.stills[0].id, status: 'none', why: 'held' });
    assert.equal(d.store.listPreviewQueue().length, 0, 'queue cleaned up after recovery');
  } finally {
    pauseStills = false;
    for (const c of pausedChildren.splice(0)) { try { c.kill('SIGCONT'); } catch { /* gone */ } }
    cp.spawn = origSpawn;
    syncBuiltinESMExports();
    await d?.stop();
  }
});

test('live queue runs owner-QoS strictly ahead of waiting agent previews and promotes an agent preview when the owner asks for it', async () => {
  const dir = tmpDir('preview-queue-live-qos');
  const footage = path.join(dir, 'footage');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(footage, { recursive: true });
  await makeClip(path.join(footage, 'a.mp4'), 'red', 4);
  await makeClip(path.join(footage, 'b.mp4'), 'blue', 4);

  // loadLimit: -1 holds agent turns so we can verify owner promotion runs immediately at owner QoS.
  const d = await startTestDaemon('pq-live-qos', { dataDir, loadLimit: -1, pollMs: 25, fcpWatch: false });
  try {
    const ids = await registerClips(d, footage, ['a.mp4', 'b.mp4']);
    const lane = await mint(d, 'worker', ['read']);

    // Agent queues preview for a.mp4 [0..1] (held by loadLimit: -1).
    const ag = await tool(d, lane, 'preview', { project: 'film', recipe: 'range', of: { asset: ids['a.mp4'], in: 0, out: 1 } });
    assert.equal(ag.status, 200, ag.text);
    assert.equal(ag.json.status, 'pending');
    let rows = d.store.listPreviewQueue('preview');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].qos, 'agent');

    // Owner requests the SAME preview -> promoted to owner QoS in memory and SQLite, renders immediately despite loadLimit: -1!
    const own = await request(`http://127.0.0.1:${d.port}/api/board/preview`, {
      method: 'POST', headers: board(d),
      body: { project: 'film', recipe: 'range', of: { asset: ids['a.mp4'], in: 0, out: 1 } },
    });
    assert.equal(own.status, 201, own.text);
    assert.equal(own.json.id, ag.json.id);

    const t0 = Date.now();
    while (d.previews.status(ag.json.id).status !== 'ready' && Date.now() - t0 < 30000) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(d.previews.status(ag.json.id).status, 'ready', 'promoted owner preview finished immediately');
    assert.equal(d.store.listPreviewQueue('preview').length, 0, 'completed promoted row deleted from preview_queue');
  } finally {
    await d.stop();
  }
});

test('recovery handles corrupted JSON, path-traversal ids, unvalidated specs, and caps recovered agent rows without crashing daemon startup', async () => {
  const dir = tmpDir('preview-queue-hardened');
  const footage = path.join(dir, 'footage');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(footage, { recursive: true });
  await makeClip(path.join(footage, 'clip.mp4'), 'red', 10);

  let d = await startTestDaemon('pq-hard-1', { dataDir, loadLimit: -1, pollMs: 25, fcpWatch: false });
  let ids;
  try {
    ids = await registerClips(d, footage, ['clip.mp4']);
    const db = d.store.db;
    const now = new Date().toISOString();
    const ins = db.prepare('INSERT INTO preview_queue (kind, preview_id, render_key, qos, lane, wait, first, spec, created) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)');

    // 1. Corrupted JSON in spec column (must not crash listPreviewQueue or startDaemon).
    ins.run('preview', 'v0000000000000001', 'k1', 'owner', null, '{not-valid-json', now);
    // 2. Path-traversal preview_id (must NEVER write outside previews dir).
    ins.run('preview', '../escaped-preview', 'k2', 'owner', null, JSON.stringify({ project: 'film', recipe: 'range', sides: [] }), now);
    // 3. Nested non-existent path preview_id (must NOT crash with ENOENT).
    ins.run('still', 'nonexistent/dir/x', 'k3', 'owner', null, JSON.stringify({ project: 'film', recipe: 'range', sides: [] }), now);
    // 4. Well-formed preview_id with invalid spec (unknown project/asset) must NOT write a .json record to disk!
    const badId = 'v0000000000000004';
    ins.run('preview', badId, 'k4', 'owner', null, JSON.stringify({ v: 3, project: 'no-such-proj', recipe: 'range', sides: [{ kind: 'asset', asset: 'a0000000000000000', in: '0', out: '1' }] }), now);
    const badStillId = 'v0000000000000005';
    ins.run('still', badStillId, 'k5', 'owner', null, JSON.stringify({ v: 3, project: 'film', recipe: 'range', sides: [{ kind: 'asset', asset: 'a0000000000000000', in: '0', out: '1' }] }), now);

    // 5. Insert 4 persisted agent previews for the SAME lane (exceeding LANE_RENDERS = 2) so recovery must cap them.
    const validIds = [];
    for (let i = 0; i < 4; i++) {
      const reqObj = { project: 'film', recipe: 'range', of: { asset: ids['clip.mp4'], in: i, out: i + 1 } };
      const looked = d.previews.lookup(reqObj);
      const spec = { v: 3, project: 'film', recipe: 'range', sides: [{ kind: 'asset', asset: ids['clip.mp4'], in: String(i), out: String(i + 1) }] };
      validIds.push(looked.id);
      ins.run('preview', looked.id, `kvalid${i}`, 'agent', 'flood-lane', JSON.stringify(spec), now);
    }
    await d.stop();

    // Restart daemon: MUST start cleanly without throwing or leaking bound ports!
    d = await startTestDaemon('pq-hard-2', { dataDir, loadLimit: 1000, pollMs: 25, fcpWatch: false });
    await d.previews.idle();

    // No path-traversal file written outside previews dir!
    assert.equal(fs.existsSync(path.join(dataDir, 'escaped-preview.json')), false, 'path traversal blocked');
    // Invalid specs MUST NOT have persisted .json files on disk!
    assert.equal(fs.existsSync(path.join(d.previews.dir, `${badId}.json`)), false, 'invalid preview spec not saved to disk');
    assert.equal(fs.existsSync(path.join(d.previews.dir, `${badStillId}.json`)), false, 'invalid still spec not saved to disk');
    // Only LANE_RENDERS (2) of the 4 flood-lane agent previews should have been recovered and rendered!
    assert.equal(d.previews.state.renders, 2, `expected LANE_RENDERS=2 recovered agent renders, got ${d.previews.state.renders}`);
    // Queue table must be completely clean (all corrupted, invalid, excess, and completed rows deleted).
    assert.equal(d.store.listPreviewQueue().length, 0, 'all corrupted/excess/completed rows cleaned up');
  } finally {
    await d?.stop();
  }
});
