// Export download tracking: daemon records an export_download event on GET /api/board/export/<id>
// (not HEAD, not on missing files, idempotent on repeat GET, board-only), exposed as downloaded in
// store, state, run reads and story reads, preserved across rebuild, upgrade and daemon restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, forged, boardGet, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { openStore, DAEMON } from '../src/store.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');

test('store records export_download idempotently, rejects non-daemon actors, survives rebuild and upgrades older views', () => {
  const dir = tmpDir('export-download-store');
  const dbFile = path.join(dir, 'cut0.db');
  const s = openStore(dbFile);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const exp = s.recordExport(DAEMON, 'demo', { name: 'v1', file: '/synthetic/v1.fcpxml', sha256: 'a'.repeat(64), info: {} });

  assert.equal(s.getExport(exp.ref).downloaded, null);
  assert.equal(s.listExports('demo')[0].downloaded, null);

  // Unknown export returns 404 Refusal.
  assert.throws(() => s.recordExportDownload(DAEMON, 'x999999'), (e) => e.name === 'Refusal' && e.status === 404);

  // Non-daemon actor cannot insert export_download into events directly.
  assert.throws(() => s.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES ('t', 1, 'export_download', 'demo', 'lane-a', 'agent', '[]', 'D', '{}', 'x', 'y')`).run(), /may not write/);

  const beforeHead = s.head().id;
  const first = s.recordExportDownload(DAEMON, exp.ref);
  assert.equal(first.recorded, true);
  assert.equal(typeof first.downloaded, 'string');
  assert.equal(s.head().id, beforeHead + 1);
  assert.equal(s.getExport(exp.ref).downloaded, first.downloaded);
  assert.equal(s.listExports('demo')[0].downloaded, first.downloaded);

  // Second call is idempotent and writes no duplicate event.
  const second = s.recordExportDownload(DAEMON, exp.ref);
  assert.equal(second.recorded, false);
  assert.equal(second.downloaded, first.downloaded);
  assert.equal(s.head().id, beforeHead + 1);

  // Rebuild preserves downloaded with zero drift.
  const snap = s.snapshot();
  assert.deepEqual(s.rebuildViews().changed, []);
  assert.deepEqual(s.snapshot(), snap);
  assert.equal(s.verifyChain().ok, true);

  // Simulate an older database whose exports table lacked downloaded: reopening upgrades cleanly.
  s.db.exec('DROP TABLE exports; CREATE TABLE exports (id TEXT PRIMARY KEY, event INTEGER NOT NULL, time TEXT NOT NULL, project TEXT NOT NULL, author TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL, data TEXT NOT NULL);');
  s.close();

  const reopened = openStore(dbFile);
  assert.equal(reopened.getExport(exp.ref).downloaded, first.downloaded);
  assert.deepEqual(reopened.rebuildViews().changed, []);
  reopened.close();
});

test('GET /api/board/export/<id> records downloaded across state, run read and story read, while HEAD, agents and missing files do not', async () => {
  const dir = tmpDir('export-download-daemon');
  const dataDir = path.join(dir, 'data');
  const keyDir = path.join(dir, 'keys');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['tone.wav']);

  const script = (name, lines) => {
    fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    return `[script:${name.replace(/\.plan$/, '')}]`;
  };
  const init = () => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' });
  const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
  const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' });

  let d = await startTestDaemon('export-dl-1', {
    dataDir, keyDir, fcpWatch: false,
    agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
  });
  try {
    const ing = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage });
    assert.equal(ing.status, 200, ing.text);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const asset = d.store.listAssets('demo')[0].id;
    const laneTok = await mint(d, 'lane-dl', ['read', 'export']);

    // Run 1: single-version done run.
    script('one.plan', [init(), result('Trim clip 1 to 1 s.\nVersions: 1')]);
    const oneMarker = script('one', [
      init(),
      say('Exporting version.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'one-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Trimmed clip 1 to 1 s.\nWhy: tight start.'),
    ]);
    const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
    const run1 = (await owner('run', { mode: 'agent', project: 'demo', text: `Trim one. ${oneMarker}` })).json.run;
    await d.runner.live.get(run1)?.done;
    assert.equal((await owner('run/go', { run: run1 })).status, 202);
    await d.runner.live.get(run1)?.done;
    const r1Before = (await boardGet(d, `/api/board/runs/${run1}`)).json;
    const x1 = r1Before.version;
    assert.match(x1, /^x\d+$/);

    // Run 2: two-version choose run (appears in run read and story read).
    script('two.plan', [init(), result('Two cuts.\nVersions: 2')]);
    const twoMarker = script('two', [
      init(),
      say('Export A.', [['a1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'J-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      say('Export B.', [['b1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'Hard cut', ranges: [{ asset, in: 1, out: 2 }] }]]),
      result('Made two versions.\nA: J-cut\nB: Hard cut\nWhy A: smooth.\nWhy B: crisp.'),
    ]);
    const run2 = (await owner('run', { mode: 'agent', project: 'demo', text: `Two options. ${twoMarker}` })).json.run;
    await d.runner.live.get(run2)?.done;
    assert.equal((await owner('run/go', { run: run2, versions: 2 })).status, 202);
    await d.runner.live.get(run2)?.done;
    const r2Before = (await boardGet(d, `/api/board/runs/${run2}`)).json;
    const [optA, optB] = r2Before.options;
    assert.ok(optA && optB);

    // Before download: downloaded is null in state, run reads, and story read.
    const stateBefore = (await boardGet(d, '/api/board/state?project=demo')).json;
    assert.ok(stateBefore.exports.every((x) => x.downloaded === null));
    assert.equal(r1Before.version_downloaded, null);
    assert.equal(r1Before.reply.version.downloaded, null);
    assert.equal(r2Before.version_downloaded, null);
    assert.deepEqual(r2Before.options.map((o) => o.downloaded), [null, null]);
    assert.deepEqual(r2Before.reply.options.map((o) => o.downloaded), [null, null]);
    const storyBefore = (await boardGet(d, '/api/board/story?project=demo')).json;
    const runChoiceBefore = storyBefore.unplaced.find((c) => c.id === `run:${run2}`);
    assert.ok(runChoiceBefore);
    assert.deepEqual(runChoiceBefore.options.map((o) => o.downloaded), [null, null]);

    // Agents and unauthenticated callers cannot download exports (403/401).
    assert.equal((await request(`${d.api}/api/board/export/${x1}`, { headers: bearer(laneTok) })).status, 403);
    assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/export/${x1}`, { headers: forged(d) })).status, 401);

    // HEAD does NOT mark the export downloaded.
    const headRes = await request(`http://127.0.0.1:${d.port}/api/board/export/${x1}`, { method: 'HEAD', headers: board(d) });
    assert.equal(headRes.status, 200);
    assert.equal(d.store.getExport(x1).downloaded, null);

    // GET marks x1 downloaded with an ISO timestamp.
    const dlEvents = (id) => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'export_download' AND ref = ?").get(id).n;
    assert.equal(dlEvents(x1), 0);
    const get1 = await boardGet(d, `/api/board/export/${x1}`);
    assert.equal(get1.status, 200);
    assert.match(get1.text, /<fcpxml /);
    assert.equal(dlEvents(x1), 1, 'wrote one export_download event');
    const dl1 = d.store.getExport(x1).downloaded;
    assert.equal(typeof dl1, 'string');
    assert.ok(Number.isFinite(Date.parse(dl1)));

    // Second GET is idempotent: preserves original timestamp and writes no new event.
    await new Promise((r) => setTimeout(r, 15));
    const get2 = await boardGet(d, `/api/board/export/${x1}`);
    assert.equal(get2.status, 200);
    assert.equal(dlEvents(x1), 1, 'second GET writes no duplicate event');
    assert.equal(d.store.getExport(x1).downloaded, dl1);

    // Download option A of run2; leave option B untouched.
    const getA = await boardGet(d, `/api/board/export/${optA.version}`);
    assert.equal(getA.status, 200);
    const dlA = d.store.getExport(optA.version).downloaded;
    assert.equal(typeof dlA, 'string');

    // Missing file on disk returns 404 and does NOT mark downloaded.
    fs.rmSync(d.store.getExport(optB.version).file, { force: true });
    const missing = await boardGet(d, `/api/board/export/${optB.version}`);
    assert.equal(missing.status, 404);
    assert.equal(d.store.getExport(optB.version).downloaded, null);

    // State, run list, run detail, and story read all reflect downloaded timestamps.
    const checkViews = async (daemon) => {
      const st = (await boardGet(daemon, '/api/board/state?project=demo')).json;
      const byId = Object.fromEntries(st.exports.map((x) => [x.id, x.downloaded]));
      assert.equal(byId[x1], dl1);
      assert.equal(byId[optA.version], dlA);
      assert.equal(byId[optB.version], null);

      const list = (await boardGet(daemon, '/api/board/runs?project=demo')).json.runs;
      const sum1 = list.find((r) => r.run === run1);
      const sum2 = list.find((r) => r.run === run2);
      assert.equal(sum1.version_downloaded, dl1);
      assert.deepEqual(sum2.options.map((o) => o.downloaded), [dlA, null]);

      const v1 = (await boardGet(daemon, `/api/board/runs/${run1}`)).json;
      assert.equal(v1.version_downloaded, dl1);
      assert.equal(v1.reply.version.downloaded, dl1);

      const v2 = (await boardGet(daemon, `/api/board/runs/${run2}`)).json;
      assert.deepEqual(v2.options.map((o) => o.downloaded), [dlA, null]);
      assert.deepEqual(v2.reply.options.map((o) => o.downloaded), [dlA, null]);

      const story = (await boardGet(daemon, '/api/board/story?project=demo')).json;
      const rc = story.unplaced.find((c) => c.id === `run:${run2}`);
      assert.deepEqual(rc.options.map((o) => o.downloaded), [dlA, null]);
    };

    await checkViews(d);
    assert.equal(d.store.verifyChain().ok, true);

    // Survives daemon restart, rebuild, and chain verification.
    await d.stop();
    d = null;
    d = await startTestDaemon('export-dl-2', {
      dataDir, keyDir, fcpWatch: false,
      agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } },
    });
    await checkViews(d);
    assert.deepEqual(d.store.rebuildViews().changed, []);
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d?.stop();
  }
});
