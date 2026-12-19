// Multi-worker resource pool scheduler, dynamic load/memory gate, and live multi-clip progress tracking.
import os from 'node:os';
import { RESOURCES, defaultResourceSlots, FIRST_ANALYSIS_TIER } from '../store.mjs';
import { run, withQos, qosNow, withReadCheck, withJobSignal } from '../media.mjs';
import { round6 } from '../records.mjs';
import { HEARD_KINDS } from './common.mjs';
import { diskFull, waitsForRoom } from '../sqlite-safe.mjs';
import { scrub } from './why.mjs';
import { openGate } from '../heavy/gate.mjs';

const LOCAL_HEAVY = new Set(['encode', 'decode', 'cpu', 'gpu']);

// The kernel's memory pressure: 1 normal, 2 warning, 4 critical. Null where it cannot be read.
export async function memoryPressure() {
  try {
    const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeoutMs: 5000 });
    const n = Number(stdout.trim());
    return Number.isInteger(n) ? n : null;
  } catch { return null; }
}

export function resolvePoolSlots(resources, pools = null) {
  const defaults = defaultResourceSlots();
  const out = {};
  for (const r of resources) {
    const raw = pools && Object.hasOwn(pools, r) ? pools[r] : defaults[r] ?? 1;
    const n = Math.floor(Number(raw));
    out[r] = Number.isFinite(n) && n >= 1 ? Math.min(16, n) : 1;
  }
  return Object.freeze(out);
}

export function createScheduler({
  store,
  handlers,
  check = null,
  log = () => {},
  loadLimit = Math.min(20, os.availableParallelism()),
  pollMs = 5000,
  pressure = memoryPressure,
  heavy = openGate,
  resources = RESOURCES,
  pools = null,
  changedWhileMeasured = new Set(),
  explain = async (e) => ({ why: 'other', error: scrub(e?.stderr || e?.message) }),
  queueSpeechWithSegment,
}) {
  const poolSlots = resolvePoolSlots(resources, pools);
  let loops = 0;
  let stopping = false;
  const wakers = new Set();
  const running = new Map();
  const stops = new Map();
  const activeByResource = new Map(resources.map((r) => [r, 0]));
  const waiters = [];
  const paused = { now: false, load: 0, limit: loadLimit, pressure: null, why: null, throttled: false };
  let stopController = null;
  // The slots that have work and wait in the line of this Mac (heavy/gate.mjs): { why: 'place' while
  // other heavy work has them all, 'memory' while the Mac is short of it }.
  const inLine = new Set();

  // Live multi-clip layer progress trackers (jobId -> tracker).
  const layerTrackersByJob = new Map();
  let layerSeq = 0;

  function emitLayerProgress(tracker) {
    if (!store.setProgress) return;
    const completed = tracker.done + tracker.failed + tracker.skipped;
    try {
      store.setProgress('job', tracker.key, {
        project: tracker.project,
        done: tracker.done,
        total: tracker.total,
        failed: tracker.failed,
        skipped: tracker.skipped,
        active: tracker.active,
        cost_usd: tracker.cost_usd,
        started_at: tracker.started_at,
        note: `${tracker.layer}: ${completed}/${tracker.total} (${tracker.done} done, ${tracker.skipped} skip, ${tracker.failed} fail)`,
        extra: { layer: tracker.layer },
      });
    } catch (e) { if (!diskFull(e)) throw e; }
  }

  function trackLayerRun({ project, layer, jobIds, skipped = 0 }) {
    if (!Array.isArray(jobIds) || jobIds.length < 2) return null;
    const key = `layer:${project}:${layer}:${++layerSeq}`;
    const tracker = {
      key,
      project,
      layer,
      total: jobIds.length + skipped,
      done: 0,
      failed: 0,
      skipped,
      active: 0,
      cost_usd: 0,
      remaining: new Set(jobIds),
      started_at: new Date().toISOString(),
    };
    for (const id of jobIds) layerTrackersByJob.set(id, tracker);
    emitLayerProgress(tracker);
    return key;
  }

  function onJobStarted(job) {
    const tracker = layerTrackersByJob.get(job.id);
    if (!tracker) return;
    tracker.active += 1;
    emitLayerProgress(tracker);
  }

  function onJobFinished(job, status, outData = null, aborted = false) {
    const tracker = layerTrackersByJob.get(job.id);
    if (!tracker) return;
    tracker.active = Math.max(0, tracker.active - 1);
    if (aborted) {
      emitLayerProgress(tracker);
      return;
    }
    if (tracker.remaining.delete(job.id)) {
      if (status === 'done') tracker.done += 1;
      else if (status === 'failed') tracker.failed += 1;
      else if (status === 'skipped') tracker.skipped += 1;
      const cost = Number(outData?.cost_usd ?? outData?.spent_usd ?? 0);
      if (Number.isFinite(cost) && cost > 0) tracker.cost_usd = round6(tracker.cost_usd + cost);
      layerTrackersByJob.delete(job.id);
    }
    emitLayerProgress(tracker);
  }

  function waitNote() {
    const loadNow = os.loadavg()[0];
    if ((paused.now && paused.why === 'load') || (Number.isFinite(loadLimit) && loadNow > loadLimit)) {
      const shownLoad = paused.now && paused.why === 'load' ? paused.load : loadNow;
      return `waiting on load (load ${Math.round(shownLoad * 10) / 10} > limit ${loadLimit})`;
    }
    const lined = [...inLine].map((x) => x.why);
    if ((paused.now && paused.why === 'memory') || lined.includes('memory')) return 'waiting on memory pressure';
    if (lined.includes('place') && !running.size) return 'waiting for other heavy work on this Mac to end';
    return null;
  }

  function statusLine(jobs) {
    // A failed job is told apart: it is not finished.
    const far = `${jobs.finished} of ${jobs.total} jobs finished${jobs.failed ? `, ${jobs.failed} failed` : ''}`;
    if (jobs.idle) return `ingest idle: ${far}`;
    return `ingest ${waitNote() ?? 'running'}: ${far}`;
  }

  // The gate: load average at or under the limit, memory pressure normal, and as much memory free as
  // the owner keeps (heavy/gate.mjs, which every other kind of heavy work asks too). Read at most once
  // per poll, so all worker coroutines share one reading. Under high load (>85% of loadLimit),
  // local heavy pools gracefully throttle down to 1 active slot instead of oversubscribing.
  let reading = null;
  let readAt = 0;
  async function gate(resource) {
    if (!reading || Date.now() - readAt >= pollMs) {
      readAt = Date.now();
      reading = (async () => ({ load: os.loadavg()[0], pressure: await pressure(), short: await heavy.short() }))();
    }
    const { load, pressure: level, short } = await reading;
    const why = load > loadLimit ? 'load' : short || (level !== null && level >= 2) ? 'memory' : null;
    const throttled = !why && Number.isFinite(loadLimit) && load > loadLimit * 0.85;
    Object.assign(paused, { now: !!why, load, limit: loadLimit, pressure: level, why, throttled });
    if (why) return false;
    const cap = throttled && LOCAL_HEAVY.has(resource) ? 1 : (poolSlots[resource] ?? 1);
    return (activeByResource.get(resource) ?? 0) < cap;
  }

  const nap = (ms) => new Promise((r) => {
    const done = () => { clearTimeout(t); wakers.delete(done); r(); };
    const t = setTimeout(done, ms);
    t.unref?.();
    wakers.add(done);
  });
  const wakeAll = () => { for (const w of [...wakers]) w(); };
  const quiet = () => !running.size && !store.listJobs({ status: 'queued', limit: 1 }).length;
  const settle = () => { if (quiet()) for (const w of waiters.splice(0)) w(); };

  // A write about a job: with no room on the disk it waits, so a job whose end is not written keeps
  // its place. What was running when cut0 stops is queued again by the next start.
  const room = waitsForRoom({ log, stopping: () => stopping, nap, everyMs: pollMs, what: 'the jobs' });

  async function slotLoop(resource) {
    loops++;
    while (!stopping) {
      try { await slot(resource); } catch (e) { log(`jobs (${resource}): ${String(e?.stack ?? e).slice(0, 400)}`); await nap(pollMs); }
    }
    loops--;
  }
  async function slot(resource) {
    while (!stopping) {
      if (!(await gate(resource))) { await nap(pollMs); continue; }
      if (stopping) break;
      const cap = paused.throttled && LOCAL_HEAVY.has(resource) ? 1 : (poolSlots[resource] ?? 1);
      if ((activeByResource.get(resource) ?? 0) >= cap) { await nap(pollMs); continue; }
      const next = store.nextJob([resource]);
      if (!next) { settle(); await nap(pollMs); continue; }
      // Its place among all heavy work on this Mac, then the job: while it waited, another slot may
      // have taken that one.
      const turn = await placeFor(next, resource);
      if (!turn) continue;
      try { await work(resource, turn, cap); } finally { turn.release(); }
    }
  }
  // Work that only talks to a service or reads a few bytes fills no place.
  async function placeFor(job, resource) {
    const me = { why: null };
    inLine.add(me);
    try {
      return await heavy.ask({
        kind: 'reading footage', first: job.tier < FIRST_ANALYSIS_TIER, place: LOCAL_HEAVY.has(resource), signal: stopController?.signal,
        onWait: (why) => { me.why = why; },
      });
    } catch (e) {
      if (e?.name === 'AbortError') return null;
      throw e;
    } finally { inLine.delete(me); }
  }
  async function work(resource, turn, cap) {
    if (stopping || (activeByResource.get(resource) ?? 0) >= cap) return;
    const job = store.nextJob([resource]);
    if (!job) return;
    // Taken in one go: between a job that is no longer queued and one that is running nobody looks.
    const started = await room(() => {
      if (store.getJob(job.id)?.status !== 'queued') return null;
      const now = store.startJob(job.id);
      activeByResource.set(resource, (activeByResource.get(resource) ?? 0) + 1);
      running.set(job.id, now);
      return now;
    });
    if (!started) return;
    onJobStarted(started);
    const t0 = Date.now();
    // The media the owner waits to see runs at utility QoS, the analysis at background.
    const level = job.tier < FIRST_ANALYSIS_TIER ? 'utility' : 'background';
    const qos = withQos(level, qosNow);
    // Stopped with cut0, or by itself when its clip left the film (stopHidden).
    const own = new AbortController();
    stops.set(job.id, own);
    const sig = stopController ? AbortSignal.any([stopController.signal, own.signal]) : own.signal;
    let status = 'done';
    let outData = null;
    let aborted = false;
    try {
      const handler = handlers[job.kind];
      if (!handler) throw new Error(`unknown job kind ${job.kind}`);
      const step = () => handler(started);
      const runWork = () => (check ? withReadCheck(check, step) : step());
      const held = () => turn.run(runWork);
      const out = (await withQos(level, () => (sig ? withJobSignal(sig, held) : held()))) ?? {};
      status = out.status ?? 'done';
      outData = out.data ?? null;
      await room(() => store.finishJob(job.id, status, { note: out.note, data: { ...(out.data ?? {}), wall_s: round6((Date.now() - t0) / 1000), qos } }));
    } catch (e) {
      if (stopping || sig?.aborted || e?.name === 'AbortError') {
        aborted = true;
        await room(() => store.db.prepare("UPDATE main.jobs SET status = 'queued', note = 'stopped while running' WHERE id = ? AND status = 'running'").run(job.id));
      } else {
        status = 'failed';
        log(`job ${job.id} ${job.kind} ${job.ref ?? ''} failed: ${String(e.stderr || e.message).split('\n')[0]}`);
        // The job keeps the plain reason; the tool's whole answer stays in the log above.
        const { why, error, saw } = await explain(e, job).catch(() => ({ why: 'other', error: scrub(e.stderr || e.message) }));
        await room(() => store.finishJob(job.id, 'failed', { error, data: { ...(e.data ?? {}), why, ...(saw ? { saw } : {}), wall_s: round6((Date.now() - t0) / 1000), qos } }));
      }
    } finally {
      stops.delete(job.id);
      running.delete(job.id);
      activeByResource.set(resource, Math.max(0, (activeByResource.get(resource) ?? 1) - 1));
    }
    onJobFinished(started, status, outData, aborted);
    if (!aborted && HEARD_KINDS.has(job.kind) && changedWhileMeasured.delete(`${job.kind}\u0000${job.project}\u0000${job.ref}`)) {
      await room(() => (job.kind === 'speech' ? queueSpeechWithSegment(job.project, job.ref) : store.enqueueJob({ project: job.project, ref: job.ref, kind: job.kind })));
    }
    // A finished job can free jobs on this or other pools.
    wakeAll();
    settle();
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    paused,
    pools: poolSlots,
    isStopping: () => stopping,
    waitNote,
    statusLine,
    wakeAll,
    trackLayerRun,
    startLoops() {
      stopping = false;
      stopController = new AbortController();
      if (!loops) {
        for (const r of resources) {
          const slots = poolSlots[r] ?? 1;
          for (let i = 0; i < slots; i++) slotLoop(r);
        }
      }
    },
    running: () => [...running.values()],
    // Work on a clip that is out of its film, or on a folder that was taken out (clips-out.mjs), is not
    // among the jobs any more: what runs of it stops, and waits in the queue until it is back.
    stopHidden() {
      const seen = store.db.prepare('SELECT 1 FROM jobs WHERE id = ?');
      for (const [id, own] of stops) if (!seen.get(id)) own.abort();
    },
    idle() {
      if (quiet()) return Promise.resolve();
      return new Promise((r) => { waiters.push(r); wakeAll(); });
    },
    async stop() {
      stopping = true;
      stopController?.abort();
      wakeAll();
      while (loops) await sleep(20);
    },
  };
}
