// DAG-parallel batch dispatch, per-scene and per-asset-shard write-lock isolation,
// ceiling enforcement under parallel completions, clip-shard fan-out + reduce + cut0://batches/<project>,
// and batch MCP tools read_many and propose_many.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, request, boardGet, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { MODERN } from '../src/mcp.mjs';

const execFileP = promisify(execFile);
async function makeDistinctClips(dir, count) {
  fs.mkdirSync(dir, { recursive: true });
  await Promise.all(Array.from({ length: count }, (_, i) => execFileP('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=30:duration=${2 + (i % 3) * 0.2}`,
    '-f', 'lavfi', '-i', `aevalsrc=0.1*sin(2*PI*${300 + i * 50}*t):s=48000:d=${2 + (i % 3) * 0.2}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
    path.join(dir, `clip-${i + 1}.mp4`),
  ])));
}

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const P = 'io.modelcontextprotocol/';
const init = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });

// Wrapper around stub-agent.mjs that logs start/end intervals to trace.jsonl and honors [delay:N] in the prompt.
function writeTraceWrapper(dir) {
  const file = path.join(dir, 'trace-stub.mjs');
  const traceFile = path.join(dir, 'trace.jsonl');
  const code = [
    "import fs from 'node:fs';",
    "import { spawn } from 'node:child_process';",
    'const [stubPath, scriptsDir, tracePath, ...rest] = process.argv.slice(2);',
    'const chunks = [];',
    'for await (const c of process.stdin) chunks.push(c);',
    "const prompt = Buffer.concat(chunks).toString('utf8');",
    'const tag = (/\\[tag:([a-z0-9._-]+)\\]/i.exec(prompt)?.[1]) ?? (/\\[script:([a-z0-9._-]+)\\]/i.exec(prompt)?.[1]) ?? "unknown";',
    'const phase = (/^Phase: (\\w+)$/m.exec(prompt)?.[1]) ?? "ask";',
    'const delayMs = Number(/\\[delay:(\\d+)\\]/.exec(prompt)?.[1] ?? 0);',
    'const startedAt = Date.now();',
    'fs.appendFileSync(tracePath, JSON.stringify({ event: "start", tag, phase, t: startedAt }) + "\\n");',
    'if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));',
    "const child = spawn(process.execPath, [stubPath, scriptsDir, ...rest], { stdio: ['pipe', 'inherit', 'inherit'] });",
    'child.stdin.end(prompt);',
    'child.on("exit", (code, sig) => {',
    '  fs.appendFileSync(tracePath, JSON.stringify({ event: "end", tag, phase, t: Date.now() }) + "\\n");',
    '  if (sig) process.kill(process.pid, sig); else process.exit(code ?? 0);',
    '});',
  ].join('\n');
  fs.writeFileSync(file, code, { mode: 0o700 });
  return { cmd: [process.execPath, file, STUB], traceFile };
}

function writeScript(scripts, name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}

function readIntervals(traceFile) {
  if (!fs.existsSync(traceFile)) return [];
  const starts = new Map();
  const intervals = [];
  for (const line of fs.readFileSync(traceFile, 'utf8').split('\n').filter(Boolean)) {
    const ev = JSON.parse(line);
    const k = `${ev.tag}:${ev.phase}`;
    if (ev.event === 'start') starts.set(k, ev.t);
    else if (ev.event === 'end' && starts.has(k)) {
      intervals.push({ tag: ev.tag, phase: ev.phase, start: starts.get(k), end: ev.t });
      starts.delete(k);
    }
  }
  return intervals;
}

function maxOverlap(intervals) {
  const pts = [];
  for (const iv of intervals) {
    pts.push([iv.start, 1], [iv.end, -1]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  let best = 0;
  for (const [, d] of pts) { cur += d; if (cur > best) best = cur; }
  return best;
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

test('DAG-parallel dispatch runs independent tasks concurrently up to max_parallel and daemon maxRuns, and waits for after[]', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-dag-par');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['clip30.mp4']);
  const { cmd, traceFile } = writeTraceWrapper(dir);
  const sOk = writeScript(scripts, 'par-ok', [init(), result('Done.')]);

  const d = await startTestDaemon('batch-dag-par', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    fcpWatch: false,
    maxRuns: 3,
    agent: { command: [...cmd, scripts, traceFile], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: { statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }) },
  });
  try {
    assert.equal(d.runner.maxRuns, 3);
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);

    const startRes = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'demo',
      title: 'Parallel DAG',
      limits: { max_parallel: 3, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'a', mode: 'ask', text: `Task A [tag:a] [delay:450] ${sOk}` },
        { key: 'b', mode: 'ask', text: `Task B [tag:b] [delay:450] ${sOk}` },
        { key: 'c', mode: 'ask', text: `Task C [tag:c] [delay:450] ${sOk}` },
        { key: 'join', mode: 'ask', text: `Join [tag:join] ${sOk}`, after: ['a', 'b', 'c'] },
      ],
    });
    assert.equal(startRes.status, 201, startRes.text);
    const batchId = startRes.json.batch.id;

    // Observe active_runs >= 2 live while a, b, c are executing concurrently!
    let sawParallel = false;
    await waitFor(async () => {
      const st = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
      if (st.active_runs >= 2) sawParallel = true;
      return st.status === 'done';
    }, 30000);

    assert.equal(sawParallel, true, 'expected active_runs >= 2 during parallel dispatch');
    const ivs = readIntervals(traceFile);
    const par = ivs.filter((x) => ['a', 'b', 'c'].includes(x.tag));
    const join = ivs.find((x) => x.tag === 'join');
    assert.equal(par.length, 3);
    assert.ok(join, 'join ran');
    assert.ok(maxOverlap(par) >= 2, `expected concurrent overlap >= 2, got ${maxOverlap(par)}`);
    for (const p of par) {
      assert.ok(join.start >= p.end - 5, `join (${join.start}) must start after ${p.tag} ended (${p.end})`);
    }
    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d.stop();
  }
});

test('per-scene write-lock and per-asset-shard isolation prevent concurrent conflicts while allowing disjoint work in parallel', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-locks');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeDistinctClips(footage, 4);
  const { cmd, traceFile } = writeTraceWrapper(dir);

  const d = await startTestDaemon('batch-locks', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    fcpWatch: false,
    maxRuns: 4,
    agent: { command: [...cmd, scripts, traceFile], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: { statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }) },
  });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 4);
    const clips = d.store.listAssets('demo').map((a) => a.id);

    assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'Scene One' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'Scene Two' })).status, 201);
    const sc1 = d.store.sceneFor('demo', 'Scene One').id;
    const sc2 = d.store.sceneFor('demo', 'Scene Two').id;

    const sPlan = writeScript(scripts, 'ag-lock.plan', [init(), result('Plan cut.\nVersions: 1')]);
    writeScript(scripts, 'ag-lock', [
      init(),
      say('Export', [['u1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'v1', ranges: [{ asset: clips[0], in: 0, out: 1 }] }]]),
      result('Exported.\nWhy: clean'),
    ]);
    const sAsk = writeScript(scripts, 'ask-lock', [init(), result('Done.')]);

    // 1. Per-scene write lock: sc1-a and sc1-b target same scene sc1 (must NOT overlap);
    //    sc2-a targets sc2 (CAN overlap with sc1-a!).
    const r1 = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'demo',
      title: 'Scene Lock Batch',
      limits: { max_parallel: 3, min_free_gb: 1 },
      policy: { auto_go: true, prerender: false },
      tasks: [
        { key: 'sc1-a', scene: sc1, mode: 'agent', text: `Edit 1 [tag:sc1-a] [delay:350] ${sPlan}` },
        { key: 'sc1-b', scene: sc1, mode: 'agent', text: `Edit 2 [tag:sc1-b] [delay:350] ${sPlan}` },
        { key: 'sc2-a', scene: sc2, mode: 'agent', text: `Edit 3 [tag:sc2-a] [delay:350] ${sPlan}` },
      ],
    });
    assert.equal(r1.status, 201, r1.text);
    const b1 = r1.json.batch.id;
    await waitFor(() => d.store.getBatch(b1)?.status === 'done', 30000);

    const ivs1 = readIntervals(traceFile);
    const spanOf = (tag) => {
      const list = ivs1.filter((x) => x.tag === tag);
      return { start: Math.min(...list.map((x) => x.start)), end: Math.max(...list.map((x) => x.end)) };
    };
    const s1a = spanOf('sc1-a');
    const s1b = spanOf('sc1-b');
    const s2a = spanOf('sc2-a');
    assert.equal(overlaps(s1a, s1b), false, `same-scene writers sc1-a and sc1-b must NOT overlap: ${JSON.stringify([s1a, s1b])}`);
    assert.equal(overlaps(s1a, s2a), true, `different-scene writers sc1-a and sc2-a SHOULD overlap: ${JSON.stringify([s1a, s2a])}`);

    // 2. Per-asset-shard lock: sh-a [c0, c1] and sh-b [c1, c2] share c1 (must NOT overlap);
    //    sh-c [c3] is disjoint (CAN overlap with sh-a!).
    fs.writeFileSync(traceFile, '');
    const r2 = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'demo',
      title: 'Shard Lock Batch',
      limits: { max_parallel: 3, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: [
        { key: 'sh-a', mode: 'ask', shard_assets: [clips[0], clips[1]], text: `A [tag:sh-a] [delay:450] ${sAsk}` },
        { key: 'sh-b', mode: 'ask', shard_assets: [clips[1], clips[2]], text: `B [tag:sh-b] [delay:450] ${sAsk}` },
        { key: 'sh-c', mode: 'ask', shard_assets: [clips[3]], text: `C [tag:sh-c] [delay:450] ${sAsk}` },
      ],
    });
    assert.equal(r2.status, 201, r2.text);
    const b2 = r2.json.batch.id;
    await waitFor(() => d.store.getBatch(b2)?.status === 'done', 30000);

    const ivs2 = readIntervals(traceFile);
    const sha = ivs2.find((x) => x.tag === 'sh-a');
    const shb = ivs2.find((x) => x.tag === 'sh-b');
    const shc = ivs2.find((x) => x.tag === 'sh-c');
    assert.equal(overlaps(sha, shb), false, `overlapping shard tasks sh-a and sh-b must NOT overlap: ${JSON.stringify([sha, shb])}`);
    assert.equal(overlaps(sha, shc), true, `disjoint shard tasks sh-a and sh-c SHOULD overlap: ${JSON.stringify([sha, shc])}`);
  } finally {
    await d.stop();
  }
});

test('hard ceilings (max_runs, max_cost_usd, max_versions, max_consecutive_failures) hold strictly under parallel dispatch', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-par-ceil');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(footage, ['clip30.mp4']);
  const { cmd, traceFile } = writeTraceWrapper(dir);

  const d = await startTestDaemon('batch-par-ceil', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    fcpWatch: false,
    maxRuns: 4,
    agent: { command: [...cmd, scripts, traceFile], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: { statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }) },
  });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const clip = d.store.listAssets('demo')[0].id;
    assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'S1' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'S2' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'demo', action: 'add', name: 'S3' })).status, 201);
    const sc1 = d.store.sceneFor('demo', 'S1').id;
    const sc2 = d.store.sceneFor('demo', 'S2').id;
    const sc3 = d.store.sceneFor('demo', 'S3').id;

    const sOk = writeScript(scripts, 'c-ok', [init(), result('Ok.', { total_cost_usd: 0.05 })]);
    const sExpensive = writeScript(scripts, 'c-cost', [init(), result('Expensive.', { total_cost_usd: 0.55 })]);
    const sFail = writeScript(scripts, 'c-fail', [init(), result('Fatal.', { subtype: 'error', is_error: true })]);
    const sPlan = writeScript(scripts, 'c-ver.plan', [init(), result('Plan.\nVersions: 1')]);
    writeScript(scripts, 'c-ver', [
      init(),
      say('Export', [['u1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'cut', ranges: [{ asset: clip, in: 0, out: 1 }] }]]),
      result('Done.\nWhy: good'),
    ]);

    // 1. max_runs: 2 with max_parallel: 4 and 4 tasks -> strictly 2 runs executed, 2 skipped!
    const rRuns = await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Cap Runs',
      limits: { max_runs: 2, max_parallel: 4, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: ['t1', 't2', 't3', 't4'].map((k) => ({ key: k, mode: 'ask', text: `${k} [delay:120] ${sOk}` })),
    });
    assert.equal(rRuns.status, 201, rRuns.text);
    const bRuns = rRuns.json.batch.id;
    await waitFor(() => d.store.getBatch(bRuns)?.status === 'stopped', 20000);
    const dRuns = (await boardGet(d, `/api/board/batches/${bRuns}`)).json;
    assert.equal(dRuns.stop_reason, 'max_runs');
    assert.equal(dRuns.counts.runs, 2);
    assert.equal(dRuns.counts.done, 2);
    assert.equal(dRuns.counts.skipped, 2);

    // 2. max_cost_usd: 0.5 with max_parallel: 2 -> first 2 cost 0.9 total, remaining 2 skipped!
    const rCost = await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Cap Cost',
      limits: { max_cost_usd: 0.5, max_parallel: 2, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: ['c1', 'c2', 'c3', 'c4'].map((k) => ({ key: k, mode: 'ask', text: `${k} [delay:100] ${sExpensive}` })),
    });
    const bCost = rCost.json.batch.id;
    await waitFor(() => d.store.getBatch(bCost)?.status === 'stopped', 20000);
    const dCost = (await boardGet(d, `/api/board/batches/${bCost}`)).json;
    assert.equal(dCost.stop_reason, 'max_cost_usd');
    assert.equal(dCost.counts.skipped, 2);

    // 3. max_versions: 1 with max_parallel: 3 on 3 distinct scenes -> strictly 1 version exported, 2 skipped!
    const rVer = await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Cap Versions',
      limits: { max_versions: 1, max_parallel: 3, min_free_gb: 1 },
      policy: { auto_go: true, prerender: false },
      tasks: [
        { key: 'v1', scene: sc1, mode: 'agent', text: `v1 ${sPlan}` },
        { key: 'v2', scene: sc2, mode: 'agent', text: `v2 ${sPlan}` },
        { key: 'v3', scene: sc3, mode: 'agent', text: `v3 ${sPlan}` },
      ],
    });
    const bVer = rVer.json.batch.id;
    await waitFor(() => d.store.getBatch(bVer)?.status === 'stopped', 30000);
    const dVer = (await boardGet(d, `/api/board/batches/${bVer}`)).json;
    assert.equal(dVer.stop_reason, 'max_versions');
    assert.equal(dVer.counts.versions, 1);
    assert.equal(dVer.counts.skipped, 2);

    // 4. max_consecutive_failures: 2 with max_parallel: 2 -> 2 fail, remaining 2 skipped!
    const rFail = await ownerPost(d, 'batch', {
      action: 'start', project: 'demo', title: 'Cap Fails',
      limits: { max_consecutive_failures: 2, max_retries: 0, max_parallel: 2, min_free_gb: 1 },
      policy: { prerender: false },
      tasks: ['f1', 'f2', 'f3', 'f4'].map((k) => ({ key: k, mode: 'ask', text: `${k} ${sFail}` })),
    });
    const bFail = rFail.json.batch.id;
    await waitFor(() => d.store.getBatch(bFail)?.status === 'stopped', 20000);
    const dFail = (await boardGet(d, `/api/board/batches/${bFail}`)).json;
    assert.equal(dFail.stop_reason, 'max_consecutive_failures');
    assert.equal(dFail.counts.failed, 2);
    assert.equal(dFail.counts.skipped, 2);
  } finally {
    await d.stop();
  }
});

test('first-class clip-shard fan-out excludes held clips, runs shards in parallel + reduce, and surfaces live metrics on /api/board/batches and cut0://batches/<project>', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-shard');
  const scripts = path.join(dir, 'scripts');
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeDistinctClips(footage, 6);
  const { cmd, traceFile } = writeTraceWrapper(dir);
  const sShard = writeScript(scripts, 'shard-ok', [init(), result('Shard analyzed.', { total_cost_usd: 0.02 })]);

  const d = await startTestDaemon('batch-shard', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    fcpWatch: false,
    maxRuns: 3,
    agent: { command: [...cmd, scripts, traceFile], limits: { ask: 30, plan: 30, agent: 30 } },
    batches: { statfs: () => ({ bavail: 100n * 1024n * 1024n, bsize: 4096n }) },
  });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('demo').length === 6);
    const allAssets = d.store.listAssets('demo').map((a) => a.id);
    const heldAsset = allAssets[0];

    // Hold 1 asset so auto-filter MUST exclude it and explicit shard.assets MUST refuse 403!
    assert.equal((await ownerPost(d, 'hold', { project: 'demo', asset: heldAsset, hold: true })).status, 201);
    const heldExplicit = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'demo',
      title: 'Explicit held refused',
      shard: { assets: [heldAsset], shard_size: 1, text: `Scan ${sShard}` },
    });
    assert.equal(heldExplicit.status, 403, heldExplicit.text);

    // Start sharded batch across filter (5 unheld clips -> 3 shards of 2, 2, 1 + 1 reduce task).
    const started = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'demo',
      title: 'Clip Shard Fan-Out',
      limits: { min_free_gb: 1 },
      policy: { prerender: false },
      shard: {
        filter: { type: 'video' },
        shard_size: 2,
        max_parallel: 3,
        text: `Analyze shard {shard_index}/{shard_count} ({clip_count} clips) [delay:300] ${sShard}: {assets}`,
        reduce: { text: `Reduce all shards [tag:reduce] ${sShard}` },
      },
    });
    assert.equal(started.status, 201, started.text);
    const batchId = started.json.batch.id;

    // Wait for completion while checking cut0://batches/demo live!
    const readerTok = await mint(d, 'shard-reader', ['read']);
    let sawLiveProgress = false;
    await waitFor(async () => {
      const r = await tool(d, readerTok, 'read', { uri: 'cut0://batches/demo' });
      assert.equal(r.status, 200, r.text);
      const b = r.json.batches.find((x) => x.id === batchId);
      if (b && b.active_runs >= 1) sawLiveProgress = true;
      return b?.status === 'done';
    }, 30000);
    assert.equal(sawLiveProgress, true, 'expected to see active_runs >= 1 on cut0://batches/demo');

    // Verify board digest + cut0://batches/demo + cut0://batches/demo/<id> metrics and privacy.
    const boardDetail = (await boardGet(d, `/api/board/batches/${batchId}`)).json;
    assert.equal(boardDetail.shards_total, 3);
    assert.equal(boardDetail.shards_done, 3);
    assert.equal(boardDetail.clips_total, 5);
    assert.equal(boardDetail.clips_done, 5);
    assert.equal(boardDetail.active_runs, 0);
    assert.equal(boardDetail.eta_s, 0);
    assert.equal(boardDetail.reported_cost_usd, 0.08);
    assert.equal(boardDetail.tasks.length, 4);
    assert.deepEqual(boardDetail.tasks[3].after, ['shard-1', 'shard-2', 'shard-3']);
    for (const t of boardDetail.tasks.slice(0, 3)) {
      assert.ok(!t.shard_assets.includes(heldAsset), 'held asset must never appear in shard tasks');
    }

    const boardList = (await boardGet(d, '/api/board/batches?project=demo')).json;
    const summary = boardList.batches.find((x) => x.id === batchId);
    assert.equal(summary.shards_done, 3);
    assert.equal(summary.shards_total, 3);
    assert.equal(summary.clips_done, 5);
    assert.equal(summary.clips_total, 5);

    const doorDetail = await tool(d, readerTok, 'read', { uri: `cut0://batches/demo/${batchId}` });
    assert.equal(doorDetail.status, 200, doorDetail.text);
    assert.equal(doorDetail.json.batch.shards_done, 3);
    assert.equal(doorDetail.json.batch.clips_done, 5);
    // share.private is false -> title & task.text must be withheld on cut0://batches/!
    assert.equal(doorDetail.json.batch.title, null);
    assert.equal(doorDetail.json.batch.tasks[0].text, undefined);

    // Bound token on another project cannot read cut0://batches/demo (404)!
    d.store.createProject(DAEMON, { id: 'other', title: 'Other' });
    const otherBound = d.store.mintToken(DAEMON, { lane: 'run-9001', scopes: ['read'], budget: { project: 'other' } }).token;
    const crossRead = await tool(d, otherBound, 'read', { uri: 'cut0://batches/demo' });
    assert.equal(crossRead.status, 404, crossRead.text);
  } finally {
    await d.stop();
  }
});

test('batch MCP tools read_many and propose_many enforce atomicity, byte bounds, bound scopes, write scopes, holds, and share gates', { timeout: 120000 }, async () => {
  const dir = tmpDir('batch-mcp-tools');
  const footage = path.join(dir, 'footage');
  await makeDistinctClips(footage, 3);

  const d = await startTestDaemon('batch-mcp-tools', {
    dataDir: path.join(dir, 'data'),
    keyDir: path.join(dir, 'keys'),
    fcpWatch: false,
  });
  try {
    assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'proj-a', folder: footage })).status, 200);
    await waitFor(() => d.store.listAssets('proj-a').length === 3);
    d.store.createProject(DAEMON, { id: 'proj-b', title: 'Proj B' });
    const assetsA = d.store.listAssets('proj-a').map((a) => a.id);
    const [clip1, clip2, heldClip] = assetsA;
    assert.equal((await ownerPost(d, 'scene', { project: 'proj-a', action: 'add', name: 'Opening' })).status, 201);
    assert.equal((await ownerPost(d, 'scene', { project: 'proj-a', action: 'add', name: 'Ending' })).status, 201);
    const sc1 = d.store.sceneFor('proj-a', 'Opening').id;
    const sc2 = d.store.sceneFor('proj-a', 'Ending').id;

    // Put heldClip on hold and add a class P speech observation on clip1 (share.speech is false!).
    assert.equal((await ownerPost(d, 'hold', { project: 'proj-a', asset: heldClip, hold: true })).status, 201);
    const rSpeech = d.store.startRun({ actor: 'cut0.speech', type: 'extractor', tool: 'whisper', version: '1' }, 'proj-a', { asset: clip1 });
    const oSpeech = d.store.observe(rSpeech, [{
      name: 'speech.text', about: { asset: clip1, in: '0', out: '1' },
      value: { text: 'SECRET TRANSCRIPT WORDS' }, class: 'P',
    }])[0];
    const rHeld = d.store.startRun({ actor: 'cut0.vision', type: 'extractor', tool: 'vision', version: '1' }, 'proj-a', { asset: heldClip });
    const oHeld = d.store.observe(rHeld, [{
      name: 'vision.frames', about: { asset: heldClip, in: '0', out: '1' },
      value: { frames: [] }, class: 'D',
    }])[0];

    let rpcId = 1;
    const mcpCall = (tok, name, args) => request(`${d.api}/mcp`, {
      method: 'POST',
      headers: {
        ...bearer(tok),
        accept: 'application/json',
        'mcp-protocol-version': MODERN,
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: {
        jsonrpc: '2.0',
        id: rpcId++,
        method: 'tools/call',
        params: {
          name,
          arguments: args,
          _meta: { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test', version: '1' } },
        },
      },
    });

    // 1. propose_many atomic success over MCP (mix of direct claim, asset shorthand claim, clip label / range_fact, and bundle).
    const laneTok = await mint(d, 'batch-agent', ['read', 'propose']);
    const propRes = await mcpCall(laneTok, 'propose_many', {
      project: 'proj-a',
      items: [
        { subject: { asset: clip1, in: 0, out: 1 }, predicate: 'moment.energy', value: 'high', confidence: 0.9, basis: 'judged' },
        { asset: clip2, in: 0, out: 1, predicate: 'shot.role', value: 'broll', confidence: 0.85, basis: 'judged' },
        { asset: clip1, from_s: 0.5, to_s: 1.5, kind: 'action_peak', label: 'bright jump', confidence: 0.8 },
        { asset: clip2, from_s: 0, to_s: 1, label: 'warm smile' }, // defaults kind -> 'label'
        { claims: [{ subject: `cut0://asset/${clip1}`, predicate: 'camera.feel', value: 'handheld' }] },
      ],
    });
    assert.equal(propRes.status, 200, propRes.text);
    const propOut = propRes.json.result.structuredContent;
    assert.equal(propRes.json.result.isError, false, propRes.text);
    assert.equal(propOut.items_count, 5);
    assert.equal(propOut.committed, 5);
    assert.equal(propOut.ids.length, 3);
    assert.equal(propOut.records.range_facts.length, 2);
    assert.equal(d.store.verifyChain().ok, true);

    // A fact of a stretch under "facts" is taken as under "range_facts".
    const under = await tool(d, laneTok, 'propose_many', { project: 'proj-a', items: [{ facts: [{ asset: clip2, from_s: 0, to_s: 1, kind: 'mood', label: 'calm' }] }] });
    assert.equal(under.status, 201, under.text);
    assert.equal(under.json.committed, 1, under.text);

    // A note of a stretch is found by an agent until that stretch is held back, and by the person after that too.
    const seen = async (key) => (await tool(d, key, 'read', { uri: 'cut0://footage/proj-a?q=wombat' })).text;
    assert.equal((await ownerPost(d, 'range_fact', { project: 'proj-a', asset: clip2, from_s: 0.5, to_s: 1, kind: 'mood', label: 'a wombat', note: 'the wombat sleeps' })).status, 201);
    assert.match(await seen(laneTok), /"from_s":0\.5,/);
    assert.equal((await ownerPost(d, 'hold', { project: 'proj-a', asset: clip2, hold: [[0.4, 1.2]] })).status, 201);
    assert.doesNotMatch(await seen(laneTok), /wombat sleeps|a wombat|"from_s":0\.5,/);
    assert.match((await boardGet(d, '/api/board/footage?project=proj-a&q=wombat')).text, /"from_s":0\.5,/);
    assert.equal((await ownerPost(d, 'release', { project: 'proj-a', asset: clip2 })).status, 201);

    // 2. propose_many atomic rollback on held asset (item #2 targets heldClip -> 0 claims/range_facts written!).
    const claimsBeforeHold = d.store.listClaims({ project: 'proj-a' }).length;
    const factsBeforeHold = d.store.listRangeFacts('proj-a').length;
    const heldProp = await tool(d, laneTok, 'propose_many', {
      project: 'proj-a',
      items: [
        { subject: `cut0://asset/${clip1}`, predicate: 'roll.check', value: 'should-rollback' },
        { subject: `cut0://asset/${heldClip}`, predicate: 'roll.check', value: 'forbidden-held' },
      ],
    });
    assert.equal(heldProp.status, 403, heldProp.text);
    assert.equal(d.store.listClaims({ project: 'proj-a' }).length, claimsBeforeHold, 'atomic rollback: zero claims committed when an item hits hold');
    assert.equal(d.store.listRangeFacts('proj-a').length, factsBeforeHold);

    // 3. propose_many atomic rollback on validation error in item #2 (unknown asset -> 0 claims/range_facts written!).
    const badProp = await tool(d, laneTok, 'propose_many', {
      project: 'proj-a',
      items: [
        { subject: `cut0://asset/${clip1}`, predicate: 'roll.check2', value: 'should-rollback' },
        { asset: 'a000000000000000', from_s: 0, to_s: 1, label: 'missing asset' },
      ],
    });
    assert.equal(badProp.status, 404, badProp.text);
    assert.equal(d.store.listClaims({ project: 'proj-a' }).length, claimsBeforeHold, 'atomic rollback: zero claims committed when an item fails validation');
    assert.equal(d.store.listRangeFacts('proj-a').length, factsBeforeHold);

    // 4. propose_many enforces scene write-scope (LANDS) and bound-token project scope!
    const sc1Mint = await request(`${d.api}/api/tokens`, {
      method: 'POST',
      headers: bearer(d.leadToken),
      body: { lane: 'scene1-only', scopes: ['read', 'propose'], project: 'proj-a', scene: sc1 },
    });
    assert.equal(sc1Mint.status, 201, sc1Mint.text);
    const sc1Tok = sc1Mint.json.token;
    const wrongScene = await tool(d, sc1Tok, 'propose_many', {
      project: 'proj-a',
      items: [{ subject: { scene: sc2 }, predicate: 'pacing', value: 'fast' }],
    });
    assert.equal(wrongScene.status, 403, wrongScene.text);
    assert.equal(d.store.listClaims({ project: 'proj-a' }).length, claimsBeforeHold);

    const boundProjA = d.store.mintToken(DAEMON, { lane: 'run-9002', scopes: ['read', 'propose'], budget: { project: 'proj-a' } }).token;
    const wrongProj = await tool(d, boundProjA, 'propose_many', {
      project: 'proj-b',
      items: [{ subject: 'project', predicate: 'mood', value: 'nope' }],
    });
    assert.equal(wrongProj.status, 403, wrongProj.text);

    // 5. propose_many refuses > 50 items with 422.
    const tooManyProps = await tool(d, laneTok, 'propose_many', {
      project: 'proj-a',
      items: Array.from({ length: 51 }, (_, i) => ({ subject: `cut0://asset/${clip1}`, predicate: `p${i}`, value: i })),
    });
    assert.equal(tooManyProps.status, 422, tooManyProps.text);

    // 6. read_many over MCP: enforces bound project isolation, holds, share.speech === false, and max_bytes!
    const readRes = await mcpCall(boundProjA, 'read_many', {
      uris: [
        `cut0://asset/${clip1}`,
        `cut0://range/${clip1}/0-1`,
        `cut0://observation/${oSpeech}`,
        `cut0://observation/${oHeld}`,
        'cut0://project/proj-b',
        'cut0://batches/proj-a',
      ],
    });
    assert.equal(readRes.status, 200, readRes.text);
    assert.equal(readRes.json.result.isError, false, readRes.text);
    const rOut = readRes.json.result.structuredContent;
    assert.equal(rOut.requested, 6);
    assert.equal(rOut.returned, 6);
    assert.equal(rOut.truncated, false);
    assert.equal(rOut.results[0].ok, true);
    assert.equal(rOut.results[1].ok, true);
    assert.equal(rOut.results[2].ok, true);
    // Class P speech MUST remain withheld!
    assert.ok(!JSON.stringify(rOut).includes('SECRET TRANSCRIPT WORDS'), 'share.speech=false must withhold transcript text in read_many');
    assert.ok(rOut.results[2].data.observation.withheld, 'speech observation must be marked withheld');
    // Held observation MUST be refused 403!
    assert.equal(rOut.results[3].ok, false);
    assert.equal(rOut.results[3].status, 403);
    // Cross-project URI for bound token MUST be refused 404!
    assert.equal(rOut.results[4].ok, false);
    assert.equal(rOut.results[4].status, 404);
    // cut0://batches/projA succeeds!
    assert.equal(rOut.results[5].ok, true);

    // 7. read_many max_bytes truncation & > 50 URIs refusal.
    const truncRes = await tool(d, laneTok, 'read_many', {
      uris: Array.from({ length: 20 }, () => `cut0://asset/${clip1}`),
      max_bytes: 1500,
    });
    assert.equal(truncRes.status, 200, truncRes.text);
    assert.equal(truncRes.json.truncated, true);
    assert.ok(truncRes.json.omitted > 0);
    assert.ok(truncRes.json.bytes <= 1500);

    const over50 = await tool(d, laneTok, 'read_many', {
      uris: Array.from({ length: 51 }, () => `cut0://asset/${clip1}`),
    });
    assert.equal(over50.status, 422, over50.text);

    assert.equal(d.store.verifyChain().ok, true);
  } finally {
    await d.stop();
  }
});
