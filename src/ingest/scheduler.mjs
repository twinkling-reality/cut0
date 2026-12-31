// Multi-worker resource pool scheduler, dynamic load/memory gate, and live multi-clip progress tracking.
import os from 'node:os';
import { RESOURCES, defaultResourceSlots, FIRST_ANALYSIS_TIER, LATER_TIER } from '../store.mjs';
import { run, withQos, qosNow, withReadCheck, withJobSignal } from '../media.mjs';
import { round6 } from '../records.mjs';
import { HEARD_KINDS } from './common.mjs';
import { diskFull, waitsForRoom } from '../sqlite-safe.mjs';
import { scrub } from './why.mjs';
import { openGate } from '../heavy/gate.mjs';
import { createCores } from '../heavy/cores.mjs';

const LOCAL_HEAVY = new Set(['encode', 'decode', 'cpu', 'gpu']);

// A step that ran out of time is tried so many times more before it counts as failed.
const LATE_TRIES = 3;
// So much of the cores may be in use when the steps that go by them start over the load limit.
const BUSY_MOST = 0.9;
// What someone waits for who has just added footage: its clips are found, a copy of one that is here is told, the
// small copy that plays is made, and the first look at its frames. Then what a first cut is made from: when it was
// filmed, how loud it is, what is heard and said in it, and the beats of the songs, which are the first of these
// (nextJob). So many of them at once over the load limit, and so many while the cores are all in use: a Mac that
// others keep full for hours would else never read them.
export const FIRST_STEPS = ['scan', 'twin', 'proxy', 'vision', 'meta', 'loudness', 'sound', 'speech', 'music'];
const FIRST_MOST = 2;
const FULL_MOST = 1;
// The other steps go on over the load limit too, but slowly: so many at once of all kinds while cores are free, and one at
// background while they are all in use (FULL_MOST). They take no slot and no place that a first step could want.
const REST_MOST = 2;
const MADE_ROOM_MOST = 2;
const ROOM_MS = 250; // so often it is looked whether a first step waits for a place that one of them has
// But for these: a model on this Mac that describes clips, or says what turns in them, when nothing else is to be done.
const IDLE_ONLY = ['look-here', 'moments', 'links', 'link-words'];
// Steps that only read the head of one file after the other: next to no memory. One at a time they go on while the memory is short,
// until the Mac runs out: a list of the clips, and stills of them, is what a first cut begins with.
const SMALL_STEPS = ['scan', 'meta'];
// The look at its pictures, so that they can be searched: one at a time, as they share one program.
const LOOK = 'visual-embed';
// Said with what ingest waits on where these go on all the same.
export const ALL_BUT_FIRST = ', all but the first steps of new footage';
// And where every step does, if slowly.
export const SLOWLY = ', and goes on slowly';
export const isFirstStep = (job) => FIRST_STEPS.includes(job.kind) && job.tier < LATER_TIER;

// What a job runs at (withQos, media.mjs). The media the board plays at utility. The first look at new footage, what a
// first cut is made from (FIRST_STEPS) and the look that makes its pictures searchable, which someone waits for, at nice:
// on a busy Mac background gets less than one core, and on a full one nothing for minutes. So does the film file that was
// asked for (deliver.mjs). The rest runs at background, as does all that is caught up on for footage from before.
const NICED = [...FIRST_STEPS, LOOK, 'deliver'];
export const isBackground = (job) => levelOf(job) === 'background' && !job.early;
export const levelOf = (job) => (job.tier < FIRST_ANALYSIS_TIER ? 'utility' : NICED.includes(job.kind) && job.tier < LATER_TIER ? 'nice' : 'background');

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

// How long a stop waits for the steps that run.
const STOP_MOST_MS = 8000;

export function createScheduler({
  store,
  stopMs = STOP_MOST_MS,
  handlers,
  check = null,
  log = () => {},
  loadLimit: askedLimit,
  cores = createCores(),
  loadOf = () => os.loadavg()[0],
  pollMs = 5000,
  pressure = memoryPressure,
  heavy = openGate,
  resources = RESOURCES,
  pools = null,
  changedWhileMeasured = new Set(),
  explain = async (e) => ({ why: 'other', error: scrub(e?.stderr || e?.message) }),
  queueSpeechWithSegment,
  // Whether a step has nothing to measure, since it was done in the same file for another film, and which steps may be so (handlers/copy.mjs).
  known = async () => false,
  shared = [],
}) {
  // The load over which only the first steps go on as usual. Where the owner set it himself, nothing at all.
  const loadLimit = askedLimit ?? Math.min(20, os.availableParallelism());
  const ownLimit = askedLimit !== undefined;
  const poolSlots = resolvePoolSlots(resources, pools);
  let loops = 0;
  let stopping = false;
  const wakers = new Set();
  const running = new Map();
  const stops = new Map();
  const activeByResource = new Map(resources.map((r) => [r, 0]));
  const resting = new Set(); // the jobs that run as one of the rest over the load limit, in no slot
  const waiters = [];
  const madeRoom = new Map(); // by job: how often it was stopped for somebody who waits
  const paused = { now: false, load: 0, limit: loadLimit, pressure: null, why: null, throttled: false, added: null };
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

  // Whether the first steps of new footage go on over the load limit (gate): not under a limit of the owner's own, nor
  // while the memory is short.
  const firstGoOn = () => !ownLimit && !(paused.now && paused.why === 'memory');
  // The rest does where it can leave a place free.
  const restGoesOn = () => firstGoOn() && (heavy.limits?.().jobs_at_once ?? Infinity) > 1;
  function waitNote() {
    const loadNow = loadOf();
    if ((paused.now && paused.why === 'load') || (Number.isFinite(loadLimit) && loadNow > loadLimit)) {
      const shownLoad = paused.now && paused.why === 'load' ? paused.load : loadNow;
      return `waiting on load (load ${Math.round(shownLoad * 10) / 10} > limit ${loadLimit})${restGoesOn() ? SLOWLY : firstGoOn() ? ALL_BUT_FIRST : ''}`;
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
  // the owner keeps (heavy/gate.mjs, which every other kind of heavy work asks too), but for SMALL_STEPS. Read at most once
  // per poll, so all worker coroutines share one reading. Under high load (>85% of loadLimit),
  // local heavy pools gracefully throttle down to 1 active slot instead of oversubscribing.
  //
  // Near the load limit and over it the first steps of footage that was just added (FIRST_STEPS) and the look at
  // its pictures still start: two at once of a kind of work while the cores themselves are not all in use (BUSY_MOST,
  // read over some seconds: heavy/cores.mjs), one while they are. Someone waits for them, and with much open the load
  // is always high. Not where the owner set the limit himself. What the other steps do then: restLoop.
  let reading = null;
  let readAt = 0;
  async function look() {
    if (!reading || performance.now() - readAt >= pollMs) {
      readAt = performance.now();
      reading = (async () => ({ load: loadOf(), busy: cores.busy(), pressure: await pressure(), short: await heavy.short(), out: await heavy.short({ small: true }) }))();
    }
    const { load, busy, pressure: level, short, out } = await reading;
    const why = short || (level !== null && level >= 2) ? 'memory' : load > loadLimit ? 'load' : null;
    const throttled = !why && Number.isFinite(loadLimit) && load > loadLimit * 0.85;
    const free = ownLimit || busy === null ? null : busy < BUSY_MOST;
    // What footage that was just added does over the limit: 'on', or 'slow' where the cores are all in use.
    const added = why !== 'load' || free === null ? null : free ? 'on' : 'slow';
    Object.assign(paused, { now: !!why, load, limit: loadLimit, pressure: level, why, throttled, added });
    return { why, throttled, free, level, out };
  }
  async function gate(resource) {
    const { why, throttled, free, level, out } = await look();
    const slots = poolSlots[resource] ?? 1;
    const active = activeByResource.get(resource) ?? 0;
    const cap = throttled && LOCAL_HEAVY.has(resource) ? 1 : slots;
    if (!why && active < cap) return { cap, pick: () => store.nextJob([resource], { first: FIRST_STEPS, ...(looking() ? { not: [LOOK] } : {}) }) };
    if (why === 'memory' && !out && !(level >= 4) && active < slots) return { cap: slots, small: true, pick: () => ([...running.values()].some((j) => SMALL_STEPS.includes(j.kind)) ? null : store.nextJob([resource], { only: SMALL_STEPS })) };
    if (why === 'memory' || free === null || active >= slots) return null;
    const most = free ? FIRST_MOST : FULL_MOST;
    return { cap: slots, pick: () => (firstIn(resource) >= most ? null : store.nextJob([resource], { only: looking() ? FIRST_STEPS : [...FIRST_STEPS, LOOK], onTime: !free })) };
  }
  const firstIn = (resource) => [...running.values()].filter((j) => j.resource === resource && isFirstStep(j)).length;
  // One of the other steps over the load limit, or null: none while a first step could start instead. One that ran out of
  // time before goes behind the others, and waits while the cores are all in use.
  function restNext(free) {
    const most = free ? FIRST_MOST : FULL_MOST;
    if (resources.some((r) => firstIn(r) < Math.min(most, poolSlots[r] ?? 1) && store.nextJob([r], { only: FIRST_STEPS, onTime: !free }))) return null;
    const rest = (onTime) => store.nextJob(resources, { not: [...FIRST_STEPS, LOOK, ...IDLE_ONLY], never: IDLE_ONLY, onTime });
    return rest(true) ?? (free ? rest(false) : null);
  }
  const looking = () => [...running.values()].some((j) => j.kind === LOOK);
  // How far the look at the pictures of new footage of a film is, or null where there is nothing of it to do:
  // { clips, rest, since, first, finding, waits, slow }. clips: how many had no turn yet or, where all had one, how
  // many are not finished, which is rest. first: the steps before it are not finished for any of them.
  // finding: a folder is still gone through, so that there may be more of them, or none yet. waits: why it
  // does not go on now, null while it does: 'memory', 'limit' (the load is over the one the owner set). slow: the
  // cores are all in use, so that it goes on one step at a time.
  function pictures(project) {
    const [row, scan] = [LOOK, 'scan'].map((kind) => store.waitedFor(kind, project));
    if (!row.clips && !scan.clips) return null;
    const waits = looking() || !paused.now ? null : paused.why === 'memory' ? 'memory' : ownLimit ? 'limit' : null;
    const rest = !!row.clips && !row.fresh;
    return { clips: rest ? row.clips : row.fresh, rest, since: row.since ?? scan.since, first: !rest && !row.ready, finding: !!scan.clips, waits, slow: !waits && paused.now && paused.added === 'slow' };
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
      const open = await gate(resource);
      if (!open) { await nap(pollMs); continue; }
      if (stopping) break;
      const { cap, pick, small = false } = open;
      const next = pick();
      if (!next) { settle(); await nap(pollMs); continue; }
      // Its place among all heavy work on this Mac, then the job: while it waited, another slot may
      // have taken that one.
      const turn = await placeFor(next, resource, small, pick);
      if (!turn) continue;
      try { await work(resource, turn, cap, pick); } finally { turn.release(); }
    }
  }
  async function restLoop() {
    loops++;
    while (!stopping) {
      try { if (!await restTurn()) await nap(pollMs); } catch (e) { log(`jobs (the rest): ${String(e?.stack ?? e).slice(0, 400)}`); await nap(pollMs); }
    }
    loops--;
  }
  async function restTurn() {
    const { why, free } = await look();
    const most = free ? REST_MOST : FULL_MOST;
    const next = !stopping && why === 'load' && free !== null && resting.size < most ? restNext(free) : null;
    const turn = next && await heavy.ask({ kind: 'reading footage', film: next.project, place: LOCAL_HEAVY.has(next.resource), spare: true });
    if (!turn) return false;
    try { return await work(next.resource, turn, most, () => { const job = restNext(free); return job?.resource === next.resource ? job : null; }, { rest: true, free }); } finally { turn.release(); }
  }
  // Somebody waits for a step that finds no place: the last of the rest makes room, one at a time, and is done again later.
  let leaving = null;
  function makeRoom() {
    if (leaving !== null) return;
    leaving = [...resting].at(-1) ?? null;
    stops.get(leaving)?.abort();
  }

  // Work that only talks to a service or reads a few bytes fills no place. The words that are read while small copies are made
  // stand in one line with these: behind them, they would never have a place on a Mac that gives cut0 only one or two.
  // More slots than one may wait for the same job, so what is asked is whether a first step is still to be started.
  async function placeFor(job, resource, small, pick) {
    const me = { why: null };
    inLine.add(me);
    const wait = setInterval(() => {
      const wanted = resting.size && me.why === 'place' ? pick() : null;
      if (wanted && (wanted.tier < FIRST_ANALYSIS_TIER || isFirstStep(wanted))) makeRoom();
    }, ROOM_MS);
    try {
      return await heavy.ask({
        kind: 'reading footage', first: job.tier < FIRST_ANALYSIS_TIER || !!job.early, back: isBackground(job), film: job.project, place: LOCAL_HEAVY.has(resource), small, signal: stopController?.signal,
        onWait: (why) => { me.why = why; },
      });
    } catch (e) {
      if (e?.name === 'AbortError') return null;
      throw e;
    } finally { clearInterval(wait); inLine.delete(me); }
  }
  // rest: one of the rest over the load limit (free: while cores were free). aside: it has nothing to measure (follow). Both
  // fill no slot. Tells whether a job was worked on.
  async function work(resource, turn, cap, pick, { rest = false, free = null, aside = false } = {}) {
    const full = () => !aside && (rest ? resting.size : activeByResource.get(resource) ?? 0) >= cap;
    if (stopping || full()) return false;
    const job = pick();
    if (!job) return false;
    // Taken in one go: between a job that is no longer queued and one that is running nobody looks.
    const started = await room(() => {
      if (store.getJob(job.id)?.status !== 'queued' || full()) return null;
      const now = store.startJob(job.id);
      if (rest) resting.add(job.id);
      else if (!aside) activeByResource.set(resource, (activeByResource.get(resource) ?? 0) + 1);
      running.set(job.id, now);
      return now;
    });
    if (!started) return false;
    onJobStarted(started);
    const t0 = Date.now();
    // Over the load limit the steps somebody waits for run at nice: at utility a full Mac leaves them next to nothing, and
    // a small copy that takes 11 s takes 109 s.
    // The rest gets a little more than background while cores are free: background keeps to the slowest of them.
    const usual = levelOf(job);
    const level = paused.added && isFirstStep(job) ? 'nice' : rest && free && usual === 'background' && job.tier < LATER_TIER ? 'utility' : usual;
    const qos = withQos(level, qosNow);
    // Stopped with cut0, or by itself when its clip left the film (stopHidden).
    const own = new AbortController();
    stops.set(job.id, own);
    const sig = stopController ? AbortSignal.any([stopController.signal, own.signal]) : own.signal;
    let status = 'done';
    let outData = null;
    let aborted = false;
    const tried = Number(started.data?.late) || 0;
    const crowded = () => rest && paused.added === 'slow';
    try {
      const handler = handlers[job.kind];
      if (!handler) throw new Error(`unknown job kind ${job.kind}`);
      const step = () => handler(started);
      const runWork = () => (check ? withReadCheck(check, step) : step());
      // Nobody waits for it: it makes room for whoever does, twice at the most, and is done again later.
      const held = () => turn.run(runWork, { yields: isBackground(job) && (madeRoom.get(job.id) ?? 0) < MADE_ROOM_MOST });
      const out = (await withQos(level, () => (sig ? withJobSignal(sig, held) : held()))) ?? {};
      if (out.steppedBack) aborted = true;
      status = out.status ?? 'done';
      outData = out.data ?? null;
      if (aborted) await room(() => store.putBack(job.id, out.steppedBack));
      else await room(() => store.finishJob(job.id, status, { note: out.note, data: { ...(out.data ?? {}), wall_s: round6((Date.now() - t0) / 1000), qos } }));
    } catch (e) {
      if (stopping || sig?.aborted || e?.name === 'AbortError') {
        aborted = true;
        await room(() => store.db.prepare("UPDATE main.jobs SET status = 'queued', note = 'stopped while running' WHERE id = ? AND status = 'running'").run(job.id));
      } else if (e?.over?.why === 'turn') {
        aborted = true;
        madeRoom.set(job.id, (madeRoom.get(job.id) ?? 0) + 1);
        await room(() => store.putBack(job.id, 'made room for work somebody waits for'));
      } else if (e?.timedOut && (tried < LATE_TRIES || crowded())) {
        // A Mac that is busy makes everything slow: that is not held against the clip. The gate lets it go on
        // when the Mac has room again, also where it is new footage (onTime). One of the rest that ran while the cores
        // were all in use has not used up a try.
        aborted = true;
        log(`job ${job.id} ${job.kind} ${job.ref ?? ''} took too long and is tried again: ${e.message}`);
        await room(() => store.putBack(job.id, 'took too long while the Mac was busy: it is tried again', { late: crowded() ? Math.max(1, tried) : tried + 1 }));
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
      if (leaving === job.id) leaving = null;
      if (!resting.delete(job.id) && !aside) activeByResource.set(resource, Math.max(0, (activeByResource.get(resource) ?? 1) - 1));
    }
    onJobFinished(started, status, outData, aborted);
    if (!aborted && HEARD_KINDS.has(job.kind) && changedWhileMeasured.delete(`${job.kind}\u0000${job.project}\u0000${job.ref}`)) {
      await room(() => (job.kind === 'speech' ? queueSpeechWithSegment(job.project, job.ref) : store.enqueueJob({ project: job.project, ref: job.ref, kind: job.kind })));
    }
    // What it took of the cores is not what others take.
    if (job.kind === LOOK) { cores.anew(); readAt = 0; }
    if (!aside && status === 'done' && !aborted && shared.includes(job.kind)) await follow(job.ref, turn);
    // A finished job can free jobs on this or other pools.
    wakeAll();
    settle();
    return true;
  }
  // What was just measured in a clip answers the same step for each other film that has the very same file, and that may free
  // others: they are written now and wait for no turn of their own.
  async function follow(ref, turn) {
    const seen = new Set();
    for (;;) {
      const next = stopping ? null : store.readyOn(ref, shared).find((j) => !seen.has(j.id));
      if (!next) return;
      seen.add(next.id);
      if (await known(next)) await work(next.resource, turn, 0, () => store.getJob(next.id), { aside: true });
    }
  }
  // At a start: what waits for a film though it was measured for another before.
  async function followAll() {
    loops++;
    try {
      const turn = shared.length ? await heavy.ask({ kind: 'reading footage', place: false, small: true, signal: stopController.signal }) : null;
      for (const ref of turn ? store.sharedWaiting(shared) : []) {
        if (stopping) break;
        await follow(ref, turn);
        await new Promise((r) => { setImmediate(r); });
      }
    } catch (e) { if (e?.name !== 'AbortError') log(`what was measured for another film could not be looked up: ${String(e?.message ?? e).split('\n')[0]}`); } finally { loops--; }
  }

  // Asked by a long job between two parts of its work: why it should stop here and wait for its next turn, or
  // null. What it has done is kept, and what it holds is free for what goes before it.
  async function stepBack(job) {
    const level = await pressure();
    if ((level !== null && level >= 2) || await heavy.short()) return 'memory';
    if (isBackground(job) && heavy.places?.pressed({ most: () => heavy.limits().jobs_at_once, ms: 0 })) return 'first';
    if ((store.getJob(job.id)?.tier ?? job.tier) >= LATER_TIER) return store.beforeLater() ? 'first' : null;
    return store.firstTurnWaits(job, { ready: true }) ? 'turn' : null;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    paused,
    pools: poolSlots,
    isStopping: () => stopping,
    waitNote,
    statusLine,
    stepBack,
    pictures,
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
        for (let i = 0; i < REST_MOST; i++) restLoop();
        followAll();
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
      // What does not hear that it is to end keeps nobody waiting: what it wrote down stays, and the step is done again after the next start.
      const until = Date.now() + stopMs;
      while (loops && Date.now() < until) await sleep(20);
      if (!loops) return;
      const left = [...running.keys()].map((id) => store.getJob(id)).filter(Boolean); log(`cut0 stops, and did not wait for ${left.map((j) => `${j.kind} ${j.ref ?? ''}`.trim()).join(', ') || 'a step'} to end: done again after the next start`);
      for (const j of left) store.db.prepare("UPDATE main.jobs SET status = 'queued', note = 'stopped while running' WHERE id = ? AND status = 'running'").run(j.id);
    },
  };
}
