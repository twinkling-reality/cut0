// Atomic multi-event hash-chain commits (appendEvents), non-chain live_progress
// state on jobs and batch_tasks surviving restarts and rebuildViews(), concurrency stress tests,
// throttled SSE broadcast on /api/board/events, and progress summaries on /api/status and /api/board/batches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { openStore, DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { tmpDir, startTestDaemon, request, board, bearer, ownerPost, waitFor } from './helpers.mjs';

function parseSse(text) {
  return text.split('\n\n').slice(0, -1).map((block) => {
    const m = {};
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) { m.comment = true; continue; }
      const i = line.indexOf(':');
      const [field, value] = i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 1).replace(/^ /, '')];
      if (field === 'data') m.data = m.data === undefined ? value : `${m.data}\n${value}`;
      else if (['id', 'event', 'retry'].includes(field)) m[field] = value;
    }
    if (m.data !== undefined) m.json = JSON.parse(m.data);
    return m;
  });
}

test('appendEvents commits multi-event batch atomically with single onHead and rolls back cleanly on error', () => {
  const dir = tmpDir('append-events');
  const dbPath = path.join(dir, 'cut0.db');
  const key = crypto.randomBytes(32);
  let headMoves = 0;
  const store = openStore(dbPath, { key, onHead: () => { headMoves += 1; } });
  try {
    store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
    const startHead = store.head();
    headMoves = 0;

    // Empty batch is a no-op.
    assert.deepEqual(store.appendEvents([]), []);
    assert.equal(headMoves, 0);
    assert.deepEqual(store.head(), startHead);

    const lane = agentActor('worker-1', { tool: 'test', version: '1' });
    const runId = store.startRun(extractorActor('probe', 'test', '1'), 'demo');
    headMoves = 0;

    const batch = Array.from({ length: 25 }, (_, i) => ({
      env: { ...lane, project: 'demo', ref: (id) => `c${id}`, class: 'D' },
      kind: 'claim',
      payload: {
        subject: 'cut0://project/demo',
        predicate: `batch.item_${i}`,
        value: { idx: i },
        confidence: 0.9,
        basis: 'measured',
        how: `item ${i}`,
        evidence: [runId],
        supersedes: null,
      },
    }));
    const written = store.appendEvents(batch);
    assert.equal(written.length, 25);
    assert.equal(headMoves, 1, 'entire batch commits in one transaction with one onHead call');
    assert.equal(store.head().id, startHead.id + 1 + 25);
    assert.equal(store.verifyChain().ok, true);
    assert.equal(store.listClaims({ project: 'demo' }).length, 25);

    // Mid-batch trigger failure rolls back every event in the batch.
    const beforeFail = store.head();
    headMoves = 0;
    assert.throws(() => {
      store.appendEvents([
        {
          env: { ...lane, project: 'demo', ref: (id) => `c${id}`, class: 'D' },
          kind: 'claim',
          payload: {
            subject: 'cut0://project/demo',
            predicate: 'rollback.check',
            value: 'should-not-persist',
            confidence: 0.8,
            basis: 'judged',
            how: 'rollback test',
            evidence: [],
            supersedes: null,
          },
        },
        {
          // Illegal: agent writing owner-only verdict kind triggers SQLite ABORT.
          env: { ...lane, project: 'demo', class: 'D' },
          kind: 'verdict',
          payload: { target: written[0].ref, verdict: 'accept' },
        },
      ]);
    });
    assert.equal(headMoves, 0, 'rolled-back batch does not fire onHead');
    assert.deepEqual(store.head(), beforeFail, 'head restored after rollback');
    assert.equal(store.listClaims({ project: 'demo', predicate: 'rollback.check' }).length, 0);
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);
  } finally {
    store.close();
  }
});

test('non-chain live_progress survives rebuildViews and DB restart without bloating event chain', () => {
  const dir = tmpDir('live-progress-persist');
  const dbPath = path.join(dir, 'cut0.db');
  const keyDir = path.join(dir, 'keys');
  const key = crypto.randomBytes(32);

  let store = openStore(dbPath, { key, keyDir });
  let jobId;
  let headBefore;
  try {
    store.createProject(DAEMON, { id: 'film', title: 'Film' });
    const job = store.enqueueJob({ project: 'film', ref: 'vlm-local-1', kind: 'vlm-batch' });
    jobId = job.id;
    store.startJob(jobId);
    headBefore = store.head();

    const p = store.setJobProgress(jobId, {
      done: 42,
      total: 100,
      failed: 1,
      skipped: 3,
      active: 4,
      rate_per_min: 18.5,
      eta_s: 175.1,
      cost_usd: 0.25,
      note: '42/100 clips',
    });
    assert.equal(p.done, 42);
    assert.equal(p.total, 100);
    assert.equal(p.failed, 1);
    assert.equal(p.skipped, 3);
    assert.equal(p.active, 4);
    assert.equal(p.rate_per_min, 18.5);
    assert.equal(p.eta_s, 175.1);
    assert.equal(p.cost_usd, 0.25);
    assert.ok(typeof p.updated_at === 'string' && p.updated_at.length > 0);

    store.setBatchTaskProgress('bt1', 'shard-1', {
      project: 'film',
      done: 12,
      total: 25,
      failed: 0,
      skipped: 1,
      active: 2,
      cost_usd: 0.08,
    });

    // Updating live_progress must NEVER append to the hash-chained events table.
    assert.deepEqual(store.head(), headBefore);
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);

    // Progress must survive rebuildViews intact.
    const afterRebuild = store.getProgress('job', String(jobId));
    assert.equal(afterRebuild.done, 42);
    assert.equal(afterRebuild.total, 100);
    assert.equal(store.getProgress('batch_task', 'bt1:shard-1').done, 12);

    // jobs.progress scalar remains numeric 0..1 while live_progress holds structured counters.
    const jRow = store.getJob(jobId);
    assert.equal(typeof jRow.progress, 'number');
    assert.ok(jRow.progress > 0.4 && jRow.progress < 0.5);
    assert.equal(jRow.live_progress.done, 42);

    store.verifyChain();
    store.rebuildViews();
  } finally {
    store.close();
  }

  // Reopen DB (restart): progress persists cleanly.
  store = openStore(dbPath, { key, keyDir });
  try {
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.head(), headBefore);
    const persistedJob = store.getProgress('job', String(jobId));
    assert.equal(persistedJob.done, 42);
    assert.equal(persistedJob.total, 100);
    assert.equal(persistedJob.cost_usd, 0.25);
    const persistedTask = store.getProgress('batch_task', 'bt1:shard-1');
    assert.equal(persistedTask.done, 12);
    assert.equal(persistedTask.total, 25);
  } finally {
    store.close();
  }
});

test('concurrency stress: parallel appendEvents batches + concurrent progress updates preserve hash-chain integrity', async () => {
  const dir = tmpDir('stress-parallel');
  const dbPath = path.join(dir, 'cut0.db');
  const key = crypto.randomBytes(32);
  const store = openStore(dbPath, { key });
  try {
    store.createProject(DAEMON, { id: 'stress', title: 'Stress' });
    const runId = store.startRun(extractorActor('stress', 'bench', '1'), 'stress');
    const job = store.enqueueJob({ project: 'stress', ref: 'stress-batch', kind: 'vlm-batch' });
    store.startJob(job.id);
    const baseId = store.head().id;

    const WORKERS = 20;
    const EVENTS_PER_WORKER = 25;
    let progressEvents = 0;
    store.watchProgress(() => { progressEvents += 1; });

    await Promise.all(Array.from({ length: WORKERS }, async (_, w) => {
      const actor = agentActor(`lane-w${w}`, { tool: 'stress', version: '1' });
      // Interleave microtask yields, progress updates, and multi-event atomic batches.
      for (let round = 0; round < 5; round++) {
        await new Promise((r) => setImmediate(r));
        const chunk = Array.from({ length: EVENTS_PER_WORKER / 5 }, (__, j) => {
          const seq = round * 5 + j;
          return {
            env: { ...actor, project: 'stress', ref: (id) => `c${id}`, class: 'D' },
            kind: 'claim',
            payload: {
              subject: 'cut0://project/stress',
              predicate: `worker.w${w}.k${seq}`,
              value: { w, seq },
              confidence: 0.95,
              basis: 'measured',
              how: `stress w=${w} seq=${seq}`,
              evidence: [runId],
              supersedes: null,
            },
          };
        });
        store.appendEvents(chunk);
        store.setJobProgress(job.id, {
          done: (w * 5 + round + 1) * 5,
          total: WORKERS * EVENTS_PER_WORKER,
          failed: 0,
          skipped: 0,
          active: WORKERS,
          cost_usd: 0,
        });
        store.setBatchTaskProgress('bt99', `shard-${w}`, {
          project: 'stress',
          done: (round + 1) * 5,
          total: EVENTS_PER_WORKER,
          failed: 0,
          skipped: 0,
          active: round < 4 ? 1 : 0,
          cost_usd: 0,
        });
      }
    }));

    const expectedTotal = baseId + WORKERS * EVENTS_PER_WORKER;
    assert.equal(store.head().id, expectedTotal);
    const chain = store.verifyChain();
    assert.equal(chain.ok, true, `chain must be valid: ${JSON.stringify(chain)}`);
    assert.equal(chain.events, expectedTotal);
    assert.equal(store.listClaims({ project: 'stress' }).length, WORKERS * EVENTS_PER_WORKER);
    assert.equal(progressEvents, WORKERS * 5 * 2);
    assert.deepEqual(store.rebuildViews().changed, [], 'views must match replayed log exactly');
  } finally {
    store.close();
  }
});

test('throttled SSE progress broadcast on /api/board/events and progress summaries on /api/status and /api/board/batches', async () => {
  const dir = tmpDir('sse-progress');
  const d = await startTestDaemon('sse-progress', {
    dataDir: path.join(dir, 'data'),
    stream: { heartbeatMs: 60000, stateMs: 60000, progressThrottleMs: 40 },
  });
  try {
    d.store.createProject(DAEMON, { id: 'p1', title: 'Project One' });
    d.store.createProject(DAEMON, { id: 'p2', title: 'Project Two' });

    // Owner-board auth checks on /api/board/events.
    const noSess = await request(`${d.origin}/api/board/events`, {
      headers: { host: `localhost:${d.port}`, 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(noSess.status, 401);
    const withToken = await request(`${d.api}/api/board/events`, {
      headers: bearer(d.leadToken),
    });
    assert.equal(withToken.status, 403);

    // Open SSE stream on /api/board/events.
    let raw = '';
    let connected = false;
    const req = http.request(`${d.origin}/api/board/events`, { headers: board(d) }, (res) => {
      assert.equal(res.statusCode, 200);
      assert.match(String(res.headers['content-type']), /text\/event-stream/);
      connected = true;
      res.on('data', (chunk) => { raw += chunk.toString('utf8'); });
    });
    req.end();
    await waitFor(() => connected && parseSse(raw).some((m) => m.event === 'progress'), { timeoutMs: 5000, everyMs: 20 });

    const job = d.store.enqueueJob({ project: 'p1', ref: 'vlm-batch-1', kind: 'vlm-batch' });
    d.store.startJob(job.id);

    // Burst 20 rapid progress updates; throttling should coalesce them while delivering final state.
    const beforeBurst = parseSse(raw).filter((m) => m.event === 'progress').length;
    for (let i = 1; i <= 20; i++) {
      d.store.setJobProgress(job.id, {
        done: i,
        total: 20,
        failed: 0,
        skipped: 0,
        active: i < 20 ? 2 : 0,
        cost_usd: i * 0.01,
      });
    }
    await waitFor(() => {
      const msgs = parseSse(raw).filter((m) => m.event === 'progress');
      return msgs.some((m) => m.json.items?.some((it) => it.scope === 'job' && it.key === String(job.id) && it.done === 20));
    }, { timeoutMs: 5000, everyMs: 20 });

    const afterBurst = parseSse(raw).filter((m) => m.event === 'progress');
    assert.ok(afterBurst.length - beforeBurst <= 4, `expected throttled burst (<=4 events), got ${afterBurst.length - beforeBurst}`);
    const latest = afterBurst.at(-1).json;
    const item = latest.items.find((it) => it.scope === 'job' && it.key === String(job.id));
    assert.equal(item.done, 20);
    assert.equal(item.total, 20);
    assert.equal(item.cost_usd, 0.2);

    // Check GET /api/status includes structured progress and respects bound token project scope.
    const stLead = await request(`${d.api}/api/status`, { headers: bearer(d.leadToken) });
    assert.equal(stLead.status, 200);
    assert.equal(stLead.json.chain.ok, true);
    assert.ok(stLead.json.progress?.jobs);
    assert.ok(stLead.json.progress?.batches);
    assert.equal(stLead.json.jobs.running[0].live_progress.done, 20);
    assert.equal(stLead.json.jobs.progress.cost_usd, 0.2);

    const boundTok = d.store.mintToken(DAEMON, {
      lane: 'bound-p2',
      scopes: ['read'],
      budget: { project: 'p2', calls_per_minute: 600 },
    }).token;
    const stBound = await request(`${d.api}/api/status`, { headers: bearer(boundTok) });
    assert.equal(stBound.status, 200);
    assert.deepEqual(stBound.json.projects, ['p2']);
    assert.equal(stBound.json.jobs.running.length, 0, 'bound token does not see p1 running jobs');
    assert.equal(stBound.json.jobs.progress.cost_usd, 0);

    // Check GET /api/board/batches includes progress summary fields.
    const batchesRes = await request(`${d.origin}/api/board/batches?project=p1`, { headers: board(d) });
    assert.equal(batchesRes.status, 200);
    assert.ok(batchesRes.json.progress);
    assert.equal(batchesRes.json.progress.total, 0);
    assert.equal(batchesRes.json.progress.done, 0);

    // Create a batch (paused via battery or owner) and verify batch-level + task-level progress fields.
    const startBatch = await ownerPost(d, 'batch', {
      action: 'start',
      project: 'p1',
      title: 'Progress check batch',
      tasks: [{ key: 't1', mode: 'ask', text: 'Summarize the clips' }],
    });
    assert.equal(startBatch.status, 201, startBatch.text);
    const btId = startBatch.json.ref;
    d.store.setBatchTaskProgress(btId, 't1', {
      project: 'p1',
      done: 3,
      total: 10,
      failed: 0,
      skipped: 0,
      active: 1,
      cost_usd: 0.05,
    });
    const bList = await request(`${d.origin}/api/board/batches?project=p1`, { headers: board(d) });
    assert.equal(bList.status, 200);
    assert.equal(bList.json.batches.length, 1);
    assert.equal(bList.json.batches[0].progress.total, 1);
    const bOne = await request(`${d.origin}/api/board/batches/${btId}`, { headers: board(d) });
    assert.equal(bOne.status, 200);
    assert.equal(bOne.json.progress.total, 1);
    assert.equal(bOne.json.tasks[0].progress.done, 3);
    assert.equal(bOne.json.tasks[0].progress.total, 10);

    req.destroy();
  } finally {
    await d.stop();
  }
});
