// Batch live metrics, morning digest builder, and owner board views (/api/board/batches, /api/board/seen).
import { Refusal, checkProjectId, unknownFields } from '../refusal.mjs';
import { round6 } from '../records.mjs';
import { runWaits, shownIn } from '../reasons.mjs';
import { json, fail, clampLimit } from './schema.mjs';
import { unsaidCosts } from './limits.mjs';

export function elapsedSecondsOf(b, now = () => Date.now()) {
  const t0 = Date.parse(b.started_at);
  const t1 = b.ended_at ? Date.parse(b.ended_at) : now();
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 0;
  return round6(Math.max(0, (t1 - t0) / 1000));
}

export function taskCountsOf(tasks, batch) {
  const c = {
    total: tasks.length, queued: 0, running: 0, retrying: 0, done: 0, blocked: 0, failed: 0, skipped: 0, stopped: 0,
    runs: batch.runs_count, versions: batch.versions_count, steps: 0,
  };
  for (const t of tasks) {
    if (Object.hasOwn(c, t.status)) c[t.status] += 1;
    if (Number.isInteger(t.milestone?.steps)) c.steps += t.milestone.steps;
  }
  return c;
}

export function batchMetricsOf(store, b, tasks, { liveRunCount = null, now = () => Date.now() } = {}) {
  const saved = store.getProgress?.('batch', b.id) ?? null;
  let done = 0;
  let failed = 0;
  let skipped = 0;
  let active = 0;
  let running = 0;
  let shardsTotal = 0;
  let shardsDone = 0;
  let clipsTotal = 0;
  let clipsDone = 0;
  for (const t of tasks) {
    if (t.status === 'done') done += 1;
    else if (t.status === 'failed' || t.status === 'blocked') failed += 1;
    else if (t.status === 'skipped' || t.status === 'stopped') skipped += 1;
    else if (t.status === 'running' || t.status === 'retrying') active += 1;
    if (t.status === 'running') running += 1;
    if (Array.isArray(t.shard_assets) && t.shard_assets.length > 0) {
      shardsTotal += 1;
      clipsTotal += t.shard_assets.length;
      if (t.status === 'done') {
        shardsDone += 1;
        clipsDone += t.shard_assets.length;
      }
    }
  }
  if (b.shard?.total_shards && shardsTotal === 0) shardsTotal = b.shard.total_shards;
  if (b.shard?.total_clips && clipsTotal === 0) clipsTotal = b.shard.total_clips;

  const activeRuns = typeof liveRunCount === 'number' ? Math.max(liveRunCount, running) : running;
  const total = tasks.length;
  const completed = done + failed + skipped;
  const elS = elapsedSecondsOf(b, now);
  let ratePerMin = saved?.rate_per_min ?? null;
  if (completed > 0 && elS >= 0.05) {
    ratePerMin = Math.round(((completed / elS) * 60) * 100) / 100;
  }
  let etaS = saved?.eta_s ?? null;
  if (active === 0 && activeRuns === 0 && (total === 0 || completed >= total || b.status === 'done' || b.status === 'stopped')) {
    etaS = 0;
  } else if (total > completed && ratePerMin && ratePerMin > 0) {
    etaS = Math.round((((total - completed) / ratePerMin) * 60) * 10) / 10;
  }
  return {
    active_runs: activeRuns,
    shards_done: shardsDone,
    shards_total: shardsTotal,
    clips_done: clipsDone,
    clips_total: clipsTotal,
    eta_s: etaS,
    progress: {
      ...(saved ?? {}),
      done,
      total,
      failed,
      skipped,
      active,
      active_runs: activeRuns,
      shards_done: shardsDone,
      shards_total: shardsTotal,
      clips_done: clipsDone,
      clips_total: clipsTotal,
      rate_per_min: ratePerMin,
      eta_s: etaS,
      cost_usd: b.reported_cost_usd,
      updated_at: saved?.updated_at && saved.updated_at > (b.updated_at ?? '') ? saved.updated_at : b.updated_at,
    },
  };
}

export function createBatchViews({ store, runner, previews, door, q, liveTasks, now }) {
  const elapsedOf = (b) => elapsedSecondsOf(b, now);
  const unsaidOf = unsaidCosts({ store, runner });
  const notKnown = (b) => { const u = unsaidOf(b); return u.runs ? { cost_not_known: u } : {}; };

  function batchSummary(b, { tasks = null, seen = null } = {}) {
    const list = tasks ?? store.listBatchTasks(b.id);
    const curSeen = seen ?? store.getSeen(b.project);
    const lastEv = b.last_event ?? b.event ?? 0;
    const metrics = batchMetricsOf(store, b, list, { liveRunCount: liveTasks.get(b.id)?.size ?? 0, now });
    return {
      id: b.id,
      project: b.project,
      title: b.title,
      status: b.status,
      stop_reason: b.stop_reason,
      pause_reason: b.pause_reason,
      stop_at: b.stop_at,
      started_at: b.started_at,
      ended_at: b.ended_at,
      updated_at: b.updated_at,
      elapsed_s: elapsedOf(b),
      reported_cost_usd: b.reported_cost_usd,
      ...notKnown(b),
      limits: b.limits,
      policy: b.policy,
      ...(b.shard ? { shard: b.shard } : {}),
      active_runs: metrics.active_runs,
      shards_done: metrics.shards_done,
      shards_total: metrics.shards_total,
      clips_done: metrics.clips_done,
      clips_total: metrics.clips_total,
      eta_s: metrics.eta_s,
      counts: taskCountsOf(list, b),
      progress: metrics.progress,
      updated_since_seen: lastEv > curSeen.event_id,
    };
  }

  async function exportMediaStatus(project, exportId) {
    if (!previews) return { still: { id: null, status: 'not made' }, preview: { id: null, status: 'not made' } };
    const req = { project, recipe: 'range', of: { export: exportId } };
    let preview;
    try { preview = previews.lookup(req, { owner: true }); } catch { preview = { id: null, status: 'none' }; }
    const still = await previews.lookupStill(req, { owner: true });
    return { still, preview };
  }

  async function batchDigest(b) {
    const tasks = store.listBatchTasks(b.id);
    const sceneNameOf = (sid) => (sid ? (store.sceneRow(b.project, sid)?.name ?? null) : null);
    const taskByRun = new Map();
    for (const t of tasks) for (const r of t.runs) taskByRun.set(r, t);

    const groups = new Map();
    const waiting = [];
    const seenWaitingKey = new Set();
    const pushWaiting = (key, item) => {
      if (seenWaitingKey.has(key)) return;
      seenWaitingKey.add(key);
      waiting.push(item);
    };
    const revealedRuns = new Set(store.listReveals(b.project).filter((r) => r.choice.startsWith('run:')).map((r) => r.choice.slice(4)));

    let readyTotal = 0;
    for (const t of tasks) {
      const sKey = t.scene ?? '';
      for (const expId of t.exports) {
        const exp = store.getExport(expId);
        if (!exp) continue;
        const runId = t.runs.find((r) => exp.author === r) ?? t.run;
        const runState = runId ? runner.stateOf(runId) : null;
        const ansRow = runId ? q.newestCall.get(runId, 'run_answer') : null;
        const ansArgs = ansRow ? json(ansRow.args, {}) : null;
        const reply = ansArgs?.reply ?? null;
        const endOpts = Array.isArray(runState?.end?.options) ? runState.end.options : null;
        const matchedOpt = endOpts?.find((o) => o.version === expId) ?? null;
        const ansOpt = matchedOpt ? reply?.options?.find((o) => o.key === matchedOpt.key) : null;
        const picked = !!matchedOpt && runState?.pick?.version === expId;
        const needsPick = runState?.status === 'choose' && !runState?.pick;
        const hide = runId ? runWaits(store, b.project, runId, reply) : false;
        const revealed = runId ? revealedRuns.has(runId) : false;
        let why;
        if (matchedOpt) {
          if (picked) why = runState.pick.why ?? ansOpt?.why ?? null;
          else if (revealed && !hide) why = ansOpt?.why ?? null;
        } else if (!hide) {
          why = reply?.why ?? null;
        }
        const direction = matchedOpt ? (matchedOpt.direction ?? ansOpt?.direction ?? null) : (reply?.direction ?? null);
        const { still, preview } = await exportMediaStatus(b.project, expId);
        if (!groups.has(sKey)) groups.set(sKey, { scene: t.scene ?? null, scene_name: sceneNameOf(t.scene), versions: [] });
        groups.get(sKey).versions.push({
          id: expId,
          name: exp.name,
          task_key: t.key,
          run: runId ?? null,
          run_url: runId ? `/api/board/runs/${runId}` : null,
          direction,
          ...(why !== undefined ? { why } : {}),
          picked,
          needs_pick: needsPick,
          option_key: matchedOpt?.key ?? null,
          option_label: matchedOpt?.label ?? null,
          downloaded: exp.downloaded ?? null,
          still,
          preview,
          created_at: exp.time,
        });
        readyTotal += 1;
      }

      if (t.status === 'blocked') {
        const isStandingNo = t.reason === 'standing-noes' || t.reason === 'ruling-conflict' || t.rulings.length > 0;
        const kind = isStandingNo ? 'standing-no' : t.reason === 'plan-waiting' ? 'plan' : t.reason === 'held' ? 'held' : 'missing-input';
        pushWaiting(`task:${t.key}`, {
          kind,
          task_key: t.key,
          scene: t.scene ?? null,
          scene_name: sceneNameOf(t.scene),
          run: t.run ?? null,
          run_url: t.run ? `/api/board/runs/${t.run}` : null,
          reason: t.reason,
          ...(t.rulings.length ? { ruling: t.rulings[0], rulings: t.rulings } : {}),
          ...(t.held ? { held: t.held } : {}),
        });
      }
      if (t.run) {
        const st = runner.stateOf(t.run);
        if (st.status === 'choose' && !st.pick) {
          pushWaiting(`pick:${t.run}`, {
            kind: 'pick',
            task_key: t.key,
            scene: t.scene ?? null,
            scene_name: sceneNameOf(t.scene),
            run: t.run,
            run_url: `/api/board/runs/${t.run}`,
            options: (st.end?.options ?? []).map((o) => ({ key: o.key, label: o.label, direction: o.direction ?? null, version: o.version })),
          });
        }
      }
    }

    const shown = shownIn(store, b.project);
    for (const p of store.listSceneProposals(b.project, { status: 'open' })) {
      const fromTask = taskByRun.get(p.author) ?? null;
      pushWaiting(`sp:${p.id}`, {
        kind: 'scene_proposal',
        proposal: p.id,
        action: p.action,
        scene: p.scene ?? null,
        scene_name: sceneNameOf(p.scene),
        author: p.author,
        ...(fromTask ? { task_key: fromTask.key, run: p.author, run_url: `/api/board/runs/${p.author}` } : {}),
        ...(shown.proposal(p) && p.reason ? { reason: p.reason } : {}),
        time: p.time,
      });
    }

    for (const h of q.projectHeldBranches.all(b.project)) {
      const fromTask = taskByRun.get(h.author) ?? null;
      pushWaiting(`held:${h.branch}`, {
        kind: 'version_held',
        branch: h.branch,
        label: h.label ?? null,
        scene: h.scene ?? null,
        scene_name: sceneNameOf(h.scene),
        held: h.held,
        author: h.author,
        ...(fromTask ? { task_key: fromTask.key, run: h.author, run_url: `/api/board/runs/${h.author}` } : {}),
      });
    }

    for (const p of store.queue(b.project)) {
      const fromTask = taskByRun.get(p.lane) ?? null;
      pushWaiting(`post:${p.id}`, {
        kind: 'question',
        post: p.id,
        title: p.title,
        lane: p.lane,
        ...(fromTask ? { task_key: fromTask.key, run: p.lane, run_url: `/api/board/runs/${p.lane}` } : {}),
        time: p.time,
      });
    }

    const failures = tasks.filter((t) => t.status === 'failed').map((t) => ({
      task_key: t.key,
      scene: t.scene ?? null,
      scene_name: sceneNameOf(t.scene),
      mode: t.mode,
      status: t.status,
      reason: t.reason,
      attempts: t.attempts,
      api_status: t.milestone?.api_status ?? null,
      cost_usd: t.cost_usd,
      run: t.run ?? null,
      run_url: t.run ? `/api/board/runs/${t.run}` : null,
      runs: t.runs,
      milestone: t.milestone,
      ended_at: t.ended_at,
    }));

    const timeline = tasks.map((t) => ({
      key: t.key,
      idx: t.idx,
      scene: t.scene ?? null,
      scene_name: sceneNameOf(t.scene),
      thread: t.thread ?? null,
      role: t.role ?? null,
      mode: t.mode,
      text: t.text,
      model: t.model ?? null,
      versions_max: t.versions_max ?? null,
      after: t.after,
      ...(t.shard_assets ? { shard_assets: t.shard_assets } : {}),
      status: t.status,
      attempts: t.attempts,
      run: t.run ?? null,
      run_url: t.run ? `/api/board/runs/${t.run}` : null,
      runs: t.runs.map((r) => ({ run: r, url: `/api/board/runs/${r}` })),
      exports: t.exports,
      cost_usd: t.cost_usd,
      reason: t.reason,
      rulings: t.rulings,
      held: t.held,
      milestone: t.milestone,
      progress: store.getProgress?.('batch_task', `${b.id}:${t.key}`) ?? null,
      started_at: t.started_at,
      ended_at: t.ended_at,
      updated_at: t.updated_at,
    }));

    const counts = {
      ...taskCountsOf(tasks, b),
      ready_versions: readyTotal,
      waiting_on_owner: waiting.length,
      failures: failures.length,
    };
    const metrics = batchMetricsOf(store, b, tasks, { liveRunCount: liveTasks.get(b.id)?.size ?? 0, now });

    return door.guard({
      id: b.id,
      project: b.project,
      title: b.title,
      status: b.status,
      stop_reason: b.stop_reason,
      pause_reason: b.pause_reason,
      stop_at: b.stop_at,
      started_at: b.started_at,
      ended_at: b.ended_at,
      updated_at: b.updated_at,
      elapsed_s: elapsedOf(b),
      reported_cost_usd: b.reported_cost_usd,
      ...notKnown(b),
      limits: b.limits,
      policy: b.policy,
      ...(b.shard ? { shard: b.shard } : {}),
      active_runs: metrics.active_runs,
      shards_done: metrics.shards_done,
      shards_total: metrics.shards_total,
      clips_done: metrics.clips_done,
      clips_total: metrics.clips_total,
      eta_s: metrics.eta_s,
      counts,
      progress: metrics.progress,
      since_seen: store.sinceSeen(b.project),
      ready_versions: [...groups.values()],
      waiting_on_owner: waiting,
      failures,
      tasks: timeline,
    });
  }

  function view(p, params) {
    if (p === '/api/board/batches') {
      const project = params.get('project');
      const limit = clampLimit(params.get('limit'), 50, 200);
      if (project !== null && project !== '') {
        checkProjectId(project, 'project');
        store.needProject(project);
        const rows = store.listBatches({ project, limit });
        const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
        const since = store.sinceSeen(project);
        const list = rows.map((b) => batchSummary(b, { tasks: tasksByBatch.get(b.id) ?? [], seen: since }));
        return door.guard({ project, since_seen: since, progress: store.batchProgressSummary(project), batches: list });
      }
      const rows = store.listBatches({ limit });
      const tasksByBatch = store.listBatchTasksFor(rows.map((b) => b.id));
      const since = store.sinceSeenAll();
      const list = rows.map((b) => batchSummary(b, { tasks: tasksByBatch.get(b.id) ?? [], seen: since[b.project] ?? { event_id: 0, time: null } }));
      return door.guard({ batches: list, since_seen: since, progress: store.batchProgressSummary() });
    }
    const m = /^\/api\/board\/batches\/(bt[1-9]\d{0,11})$/.exec(p);
    if (!m) return undefined;
    const b = store.getBatch(m[1]);
    if (!b) throw new Refusal({ field: 'batch', fix: `no batch ${m[1]}.` }, 404);
    return batchDigest(b);
  }

  function markSeenRoute(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      fail('seen', 'seen body must be an object: {"project", "event_id"?}.');
    }
    const bad = unknownFields(body, ['project', 'event_id'], { what: 'seen' });
    if (bad.length) throw new Refusal(bad);
    const project = checkProjectId(body.project, 'project');
    store.needProject(project);
    const seen = store.markSeen(project, body.event_id);
    return { project, seen, since_seen: store.sinceSeen(project) };
  }

  return { view, markSeen: markSeenRoute };
}
