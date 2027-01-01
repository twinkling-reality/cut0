// Progressive VLM handlers (single clip and parallel batch) with auto-managed loopback llama-server
// lifecycle for local Qwen3-VL-8B batches and live non-chain progress streaming. Also the start of the cloud
// batch as the owner has it in Settings: what one would do, how far one is, and its stop.
import fs from 'node:fs';
import path from 'node:path';
import { checkInput, jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { OTHER_PROVIDER, VLM_SYSTEM_CLIP, analyseAssetVlm, hasCompletedVlmRun, selectUnheldTimestamps, startLocalVlmServer, stillsRoute, whoPays } from '../../vlm.mjs';
import { SENT_EXTRACTOR, STILLS_MAX_PX, cloudCostOf, cloudModelOf, roomUnder, sameQuestion, stillTokens, stillsLimits, stillsSpentUsd } from '../../stills-sent.mjs';
import { staysOnThisMac, wordsToCome } from '../../asks-out.mjs';
import { neverOf } from '../../keep-out.mjs';
import { round6 } from '../../records.mjs';
import { HELD } from '../common.mjs';

const REFUSED_BEFORE = 'No still was sent: a moment ago the agent program was found not to be served by Anthropic';
// Why a call cannot be made for any clip, whichever comes next.
const FOR_ALL = new Set([OTHER_PROVIDER, 'no agent program', 'not started']);
// What a clip costs before enough of them were paid for to know: the words it is asked with, at three letters a token,
// and an answer with what is thought before it. From PAID on it is what those cost on average.
const ASKED_TOKENS = Math.ceil((VLM_SYSTEM_CLIP.length + 220) / 3);
const ANSWER_TOKENS = 1200;
const PAID = 5;
const CLOUD_JOBS = "project = ? AND kind IN ('vlm', 'vlm-batch') AND json_extract(data, '$.backend') = 'cloud'";
// What Claude Code and the API say when a limit of the account is reached: the next clip would be told the same.
const ACCOUNT_LIMIT = /\bhit your\b.*\b(?:limit|budget)\b|\b(?:weekly|session|usage|spend) limit|exceeds your group's budget|usage credits|credit balance|quota exceeded/i;

export function createVlmHandlers(ctx, { isStopping = () => false } = {}) {
  const { store, dataDir, dirs, log, sourceFile, localFile, ownFile } = ctx;

  ctx.cloudPlan = cloudPlan;
  ctx.cloudGoing = cloudGoing;

  function cloudGoing(project) {
    return store.db.prepare(`SELECT id, status FROM jobs WHERE ${CLOUD_JOBS} AND status IN ('queued', 'running') ORDER BY id`).all(project);
  }
  // Ends all that asks Claude for descriptions of a film's clips: what waits is not begun, and what goes takes no
  // other clip. Stills that have left are paid for, so what comes back for them is kept. The job itself says that it
  // was stopped, so that it does not go on where cut0 was quit before its last answer came.
  function stopCloud(project) {
    const jobs = cloudGoing(project);
    for (const { id, status } of jobs) {
      if (status === 'queued') store.finishJob(id, 'skipped', { note: 'stopped before it began' });
      else store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.stopped', 'owner') WHERE id = ?").run(id);
    }
    return jobs.length;
  }
  const isStopped = (id) => store.db.prepare("SELECT json_extract(data, '$.stopped') AS by FROM main.jobs WHERE id = ?").get(id)?.by === 'owner';

  // What a start would do with a film as it is now, for the owner to see before it: the clips it would describe, the stills
  // that would go for them and about what that costs, for `only_new`, the clips no cloud model has described, and for `all`,
  // with those that only another model did; how many are `described`; and what is left out and why. For nothing, and counted
  // with the clips alone: another file of a clip takes over what is said of that one, and so does the very same file what was
  // said of it for another film (copy.mjs).
  function cloudPlan(project) {
    const model = cloudModelOf(store, project);
    const { stills_max, cap_usd } = stillsLimits(store, project);
    const [told, before, there, thereSame, declined, paid] = [new Set(), new Set(), new Set(), new Set(), new Set(), []];
    for (const r of store.db.prepare(`SELECT r.project, r.asset, r.extractor AS x, r.params, EXISTS (SELECT 1 FROM main.observations o WHERE o.run = r.id AND o.name = 'vlm.shot') AS told
      FROM main.runs r WHERE r.project IN (SELECT id FROM projects) AND r.extractor IN ('cut0.vlm', '${SENT_EXTRACTOR}') AND json_extract(r.params, '$.backend') = 'cloud'`).all()) {
      const p = JSON.parse(r.params); const here = r.project === project;
      const same = sameQuestion(p, { model });
      if (r.x === SENT_EXTRACTOR) { if (here && p.declined && same) declined.add(r.asset); continue; }
      if (!r.told || (p.pass ?? 'clip') !== 'clip') continue;
      if (here) (same ? told : before).add(r.asset); else if (!p.carried_from) { there.add(r.asset); if (same) thereSame.add(r.asset); }
      if (here && same && p.sent && Number.isFinite(p.cost_usd)) paid.push(p.cost_usd);
    }
    const newest = new Map(); // of each clip its moments, as they were found last
    for (const m of store.db.prepare("SELECT asset, run, in_s, out_s FROM observations WHERE project = ? AND name = 'segment.moment' AND in_s IS NOT NULL").all(project)) {
      const run = Number(m.run.slice(1)); const at = newest.get(m.asset);
      if (!at || run > at.run) newest.set(m.asset, { run, moments: [m] }); else if (run === at.run) at.moments.push(m);
    }
    const linked = new Set(store.db.prepare("SELECT DISTINCT asset FROM observations WHERE project = ? AND name = 'copy.of'").all(project).map((r) => r.asset));
    const [asks, unheard] = [staysOnThisMac(store), wordsToCome(store)]; const never = neverOf(store, project);
    const left_out = { held: 0, asks_out: 0, unheard: 0, not_here: 0, unread: 0, declined: 0, photos: 0 };
    const [seen, open, at_path] = [new Map(), new Map(), new Map()];
    for (const r of store.db.prepare("SELECT asset, path FROM asset_paths WHERE project = ? AND path LIKE '/%' ORDER BY event").all(project)) if (!at_path.has(r.asset)) at_path.set(r.asset, r.path);
    // Its file: where it came in from, which is looked at first and by itself for a film of many clips.
    const fileOf = (id) => (at_path.has(id) && ownFile(at_path.get(id), seen) ? at_path.get(id) : localFile(project, id, seen));
    let described = 0;
    for (const a of store.listAssets(project)) {
      if (a.type === 'image') left_out.photos += 1;
      if (a.type !== 'video') continue;
      const held = store.heldOf(a.id);
      const file = held === true ? null : fileOf(a.id);
      const holds = file ? [held, store.holdOf(a.id, file)] : [true];
      const at = holds.includes(true) ? [] : selectUnheldTimestamps({ durationS: a.duration, moments: newest.get(a.id)?.moments, hold: [...holds, never.get(a.id)].filter(Array.isArray).flat(), maxFrames: stills_max });
      if (held === true || (file && a.duration > 0 && !at.length)) left_out.held += 1;
      else if (told.has(a.id) || before.has(a.id)) described += 1;
      else if (asks.has(a.id)) left_out.asks_out += 1;
      else if (never.get(a.id) === true) left_out.never = (left_out.never ?? 0) + 1; // only there where there is one
      else if (unheard.has(a.id)) left_out.unheard += 1;
      else if (!file) left_out.not_here += 1;
      else if (!(a.duration > 0)) left_out.unread += 1;
      else if (declined.has(a.id)) left_out.declined += 1;
      if (at.length && !told.has(a.id) && !declined.has(a.id) && !asks.has(a.id) && never.get(a.id) !== true && !unheard.has(a.id)) open.set(a.id, { stills: at.length, tokens: at.length * tokensOf(a), whole: !held });
    }
    const each = paid.length >= PAID ? paid.reduce((a, b) => a + b, 0) / paid.length : null;
    // `known`: whether the clip that one is another file of is described, `said`: the clips that are, for another film.
    const over = (ids, known, said) => {
      const going = new Set(ids);
      const asked = ids.filter((id) => {
        if (open.get(id).whole && said.has(id)) return false;
        const first = linked.has(id) ? ctx.sourceFor?.(project, id)?.source.id : null;
        return !first || !(going.has(first) || known(first));
      }).map((id) => open.get(id));
      return { clips: ids.length, stills: asked.reduce((n, x) => n + x.stills, 0), usd: round6(asked.reduce((sum, x) => sum + (each ?? cloudCostOf(model, { input: x.tokens + ASKED_TOKENS, output: ANSWER_TOKENS })), 0)) };
    };
    const all = [...open.keys()]; const only_new = all.filter((id) => !before.has(id));
    return {
      only_new: over(only_new, (id) => told.has(id) || before.has(id), there), all: over(all, (id) => told.has(id), thereSame),
      described, room: roomUnder(store, project, cap_usd) !== 'stop', left_out, items: { only_new, all },
    };
  }
  // A still of a clip, at most STILLS_MAX_PX on its longer side; one whose size is not known is as large as one can be.
  function tokensOf({ width, height }) {
    const k = Math.min(1, STILLS_MAX_PX / Math.max(width ?? 0, height ?? 0));
    return width > 0 && height > 0 ? stillTokens(width * k, height * k) : stillTokens(STILLS_MAX_PX, STILLS_MAX_PX);
  }

  // How the starts of a film stand: how far the one that is going is, else what one would do; how the last one ended;
  // by which way the stills go and who pays for them (vlm.mjs), which Claude Code is asked with `who` alone, where he turned this on.
  function cloudStarts(project, { who = false } = {}) {
    const jobs = cloudGoing(project).map(({ id }) => store.getJob(id));
    const of = (job) => ({ done: 0, failed: 0, skipped: 0, total: job.kind === 'vlm' ? 1 : job.data.items?.length ?? 0, ...(job.live_progress?.total ? job.live_progress : {}) });
    const sum = (what) => jobs.reduce((n, job) => n + what(of(job)), 0);
    const going = jobs.length ? {
      stage: jobs.every((job) => job.status === 'queued') ? 'queued' : jobs.some((job) => isStopped(job.id)) ? 'stopping' : 'describing',
      done: sum((x) => x.done + x.failed + x.skipped), of: sum((x) => x.total), cost_usd: round6(sum((x) => x.cost_usd ?? 0)), eta_s: Math.max(0, ...jobs.map((job) => of(job).eta_s ?? 0)) || null,
    } : null;
    const last = store.db.prepare(`SELECT ended, status, error, data FROM jobs WHERE ${CLOUD_JOBS} AND kind = 'vlm-batch' AND status NOT IN ('queued', 'running') AND started IS NOT NULL ORDER BY id DESC LIMIT 1`).get(project);
    const d = last ? JSON.parse(last.data) : null;
    const { items: _items, ...plan } = going ? {} : cloudPlan(project);
    return {
      route: stillsRoute(ctx.agent), pays: whoPays(ctx.agent, { ask: who && store.settingOf(project, 'vlm.cloud') === true }), going, plan: going ? null : plan,
      last_start: d ? { ended: last.ended, done: (d.done ?? 0) + (d.already_done ?? 0), of: d.total ?? d.items?.length ?? 0, failed: d.failed ?? 0, stopped: d.stopped ?? null, why: last.error ?? d.why ?? null } : null,
    };
  }

  // What is said of a clip already is not asked again: what this model said of the same file for another film is written here
  // instead, and where only new clips go (only_new), so is what any did. True when nothing is left to ask.
  function saidAlready(project, id, { force, only_new, pass, momentRange = null }) {
    if (force) return false;
    ctx.saidBefore?.(project, id, only_new ? null : { model: cloudModelOf(store, project), pass, momentRange });
    return only_new === true && hasCompletedVlmRun(store, project, id, { backend: 'cloud', pass }) !== null;
  }

  function vlmInputFile(project, asset) {
    const src = sourceFile(project, asset.id);
    const served = asset.media?.serve;
    const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
    return { src, file: proxied && fs.existsSync(served) ? served : src };
  }

  // Progressive VLM layer (cut0.vlm): supports BOTH local Qwen3-VL-8B (default, 100% offline)
  // and opt-in first-party Anthropic Cloud Vision (gated on vlm.cloud: true, unheld keyframes only,
  // resumable progress). cap_usd and max_frames are what was asked for: the pass takes the owner's
  // numbers wherever they are lower.
  async function vlm(job) {
    const d = job.data ?? {};
    const backend = d.backend === 'cloud' ? 'cloud' : 'local';
    if (backend === 'cloud' && store.settingOf(job.project, 'vlm.cloud') !== true) {
      return { status: 'skipped', note: 'vlm.cloud is off for this project' };
    }
    if (backend === 'cloud' && isStopped(job.id)) return { status: 'skipped', note: 'stopped by the owner' };
    const asset = store.getAsset(job.ref);
    if (!asset || asset.type !== 'video') return { status: 'skipped', note: 'not a video asset' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const { src, file } = vlmInputFile(job.project, asset);
    if (store.holdOf(asset.id, src) === true) return HELD;
    if (file === src) await checkInput(src, 'video');
    const pass = d.pass === 'moment' ? 'moment' : 'clip';
    const momentRange = Array.isArray(d.moment_range) ? d.moment_range : null;
    if (backend === 'cloud') saidAlready(job.project, asset.id, { force: d.force === true, pass, momentRange });
    const r = await analyseAssetVlm({
      store,
      project: job.project,
      assetId: asset.id,
      file,
      backend,
      pass,
      momentRange,
      capUsd: d.cap_usd ?? null,
      maxFrames: d.max_frames ?? null,
      workDir: dirs.work,
      modelsDir: path.join(dataDir, 'models', 'qwen3-vl-8b'),
      localServerUrl: typeof d.local_server_url === 'string' && d.local_server_url ? d.local_server_url : null,
      force: d.force === true,
      agent: ctx.agent ?? null,
      stopped: () => isStopped(job.id),
    });
    if (r.status === 'budget_stopped') return { status: 'skipped', note: r.reason, data: r };
    if (r.status === 'skipped') return { status: 'skipped', note: r.reason === 'not_served_by_anthropic' ? REFUSED_BEFORE : r.reason, data: r };
    return {
      note: `${backend} ${r.pass} VLM: ${r.segments} seg${r.segments === 1 ? '' : 's'}, ${r.keyframes} frames${r.cost_usd ? `, $${r.cost_usd.toFixed(4)}` : ''} (${r.wall_ms} ms)`,
      data: r,
    };
  }

  async function vlmBatch(job) {
    const d = job.data ?? {};
    const backend = d.backend === 'cloud' ? 'cloud' : 'local';
    const pass = d.pass === 'moment' ? 'moment' : 'clip';
    const capUsd = d.cap_usd ?? null;
    const maxFrames = d.max_frames ?? null;
    const explicitServerUrl = typeof d.local_server_url === 'string' && d.local_server_url ? d.local_server_url : null;
    const force = d.force === true;
    const maxConc = backend === 'cloud' ? 8 : 2;
    const concurrency = Math.max(1, Math.min(maxConc, Number(d.concurrency) || (backend === 'cloud' ? 4 : 1)));
    // Copies of clips that are in the batch come last, once those are done: what is said of the one is
    // carried over to the other (copy.mjs).
    const given = Array.isArray(d.items) ? d.items : [];
    const idOf = (item) => (typeof item === 'string' ? item : item?.asset);
    const named = new Set(given.map(idOf));
    const isCopy = (item) => named.has(ctx.sourceFor?.(job.project, idOf(item))?.source.id);
    const items = [...given.filter((x) => !isCopy(x)), ...given.filter(isCopy)];
    const firsts = given.filter((x) => !isCopy(x)).length;
    let firstsLeft = firsts;
    let letCopiesGo;
    const firstsDone = new Promise((r) => { letCopiesGo = r; });
    if (backend === 'cloud' && store.settingOf(job.project, 'vlm.cloud') !== true) {
      return { status: 'skipped', note: 'vlm.cloud is off for this project' };
    }
    if (backend === 'cloud' && isStopped(job.id)) return { status: 'skipped', note: 'stopped by the owner' };

    let cursor = 0;
    let processed = 0;
    let done = 0;
    let skipped = 0;
    let alreadyDone = 0;
    let declined = 0;
    let failed = 0;
    let consecutiveFailures = 0;
    let budgetStopped = false;
    let quotaStopped = false;
    let refused = null; // why no clip can be asked about: said once, and no other is tried
    let halted = false; // by the owner
    let cut = false; // a clip was on its way as cut0 was quit
    let lastError = null;
    let inFlight = 0;
    const errors = [];
    const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');
    const startedAt = new Date().toISOString();
    const spendBase = backend === 'cloud' ? stillsSpentUsd(store, job.project) : 0;
    let lastEmitAt = 0;

    const emitProgress = (forceEmit = false) => {
      const nowMs = Date.now();
      if (!forceEmit && nowMs - lastEmitAt < 250) return;
      lastEmitAt = nowMs;
      const spent = backend === 'cloud' ? stillsSpentUsd(store, job.project) : 0;
      const batchCost = Math.max(0, spent - spendBase);
      const note = `${backend} ${pass} VLM: ${processed}/${items.length} (${done} done, ${skipped} skip, ${failed} fail${backend === 'cloud' ? `, $${spent.toFixed(2)}` : ''}${budgetStopped ? ', cap hit' : ''}${quotaStopped ? ', quota stopped' : ''})`;
      if (store.setJobProgress) {
        store.setJobProgress(job.id, {
          done,
          total: items.length,
          failed,
          skipped,
          active: inFlight,
          cost_usd: batchCost,
          started_at: startedAt,
          note,
          extra: { backend, pass, already_done: alreadyDone },
        });
      } else {
        store.jobProgress(job.id, processed / Math.max(1, items.length), note);
      }
    };

    emitProgress(true);

    // Auto-manage a loopback llama-server for multi-clip local batches (falls back cleanly to llama-mtmd-cli).
    let managedServer = null;
    if (backend === 'local' && !explicitServerUrl && d.auto_server !== false && (items.length >= 2 || pass === 'moment')) {
      managedServer = await startLocalVlmServer({
        modelsDir,
        slots: concurrency,
        log,
      });
    }
    const localServerUrl = explicitServerUrl ?? managedServer?.url ?? null;

    const ended = () => isStopping() || jobSignalNow()?.aborted || budgetStopped || quotaStopped || !!refused || halted;
    const worker = async () => {
      while (!ended()) {
        if (backend === 'cloud' && isStopped(job.id)) { halted = true; break; }
        const idx = cursor++;
        if (idx >= items.length) return true;
        const item = items[idx];
        const aid = idOf(item);
        if (idx >= firsts && firstsLeft > 0) { await firstsDone; if (ended()) break; }
        const momentRange = Array.isArray(item?.moment_range) ? item.moment_range : null;
        inFlight++;
        emitProgress(false);
        try {
          const asset = store.getAsset(aid);
          if (!asset || asset.type !== 'video' || store.heldOf(asset.id) === true || !store.inProject(job.project, asset.id)) {
            skipped++;
          } else {
            const src = localFile(job.project, asset.id);
            if (!src || store.holdOf(asset.id, src) === true) {
              skipped++;
            } else {
              const served = asset.media?.serve;
              const proxied = !!served && served !== src && asset.media?.proxy && !asset.media?.remux;
              const file = proxied && fs.existsSync(served) ? served : src;
              if (file === src) await checkInput(src, 'video');
              const only_new = d.only_new === true;
              const free = ctx.carry?.('vlm', job.project, asset.id, { backend, pass, force, only_new, moment_range: momentRange }) || (backend === 'cloud' && saidAlready(job.project, asset.id, { force, only_new, pass, momentRange }));
              const r = free ? { status: 'done' } : await analyseAssetVlm({
                store,
                project: job.project,
                assetId: asset.id,
                file,
                backend,
                pass,
                momentRange,
                capUsd,
                maxFrames,
                workDir: dirs.work,
                modelsDir,
                localServerUrl,
                force,
                agent: ctx.agent ?? null,
                stopped: () => halted || isStopped(job.id),
              });
              if (r.status === 'done') { done++; consecutiveFailures = 0; }
              else if (r.reason === 'stopped' || r.reason === 'off') halted = true;
              else if (r.status === 'budget_stopped') budgetStopped = true;
              else if (r.reason === 'already_done') { skipped++; alreadyDone++; consecutiveFailures = 0; }
              else if (r.reason === 'declined') { skipped++; declined++; consecutiveFailures = 0; }
              else {
                skipped++;
                if (r.reason === 'not_served_by_anthropic') refused ??= REFUSED_BEFORE;
              }
            }
          }
        } catch (e) {
          // Turned off since this clip was taken: nothing is wrong with the clip.
          if (backend === 'cloud' && store.settingOf(job.project, 'vlm.cloud') !== true) { halted = true; continue; }
          if (isStopping() || jobSignalNow()?.aborted) { cut = true; continue; }
          if (FOR_ALL.has(e?.why)) refused = e.message;
          failed++;
          consecutiveFailures++;
          const rawMsg = String(e?.message || e);
          lastError = rawMsg.split('\n')[0].slice(0, 200);
          const msg = `${aid}: ${rawMsg.split('\n')[0].slice(0, 160)}`;
          if (errors.length < 25) errors.push(msg);
          log(`vlm-batch ${backend}/${pass} ${msg}`);
          if (ACCOUNT_LIMIT.test(rawMsg) || consecutiveFailures >= 10) {
            quotaStopped = true;
          }
        } finally {
          inFlight--;
          processed++;
          partDone();
          if (idx < firsts && --firstsLeft === 0) letCopiesGo();
          emitProgress(processed >= items.length);
        }
      }
      return false;
    };
    // One that finds no clip left goes, and the copies still wait for those the others are at. One that ends before its time
    // leaves clips that they would wait for in vain: they go, and end too.
    const work = () => worker().then((ranOut) => { if (!ranOut) letCopiesGo(); }, (e) => { letCopiesGo(); throw e; });

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, work));
    } finally {
      if (managedServer) await managedServer.stop().catch(() => {});
    }
    emitProgress(true);
    // cut0 is being quit with clips left: the job waits for it to start again, and passes over what is described by then.
    if ((cut || processed < items.length) && !budgetStopped && !quotaStopped && !refused && !halted) throw Object.assign(new Error('stopped with cut0'), { name: 'AbortError' });

    const spentUsd = backend === 'cloud' ? stillsSpentUsd(store, job.project) : 0;
    return {
      note: `${backend} ${pass} VLM batch: ${done} done, ${skipped} skipped (${alreadyDone} already done${declined ? `, ${declined} declined` : ''}), ${failed} failed${backend === 'cloud' ? `, $${spentUsd.toFixed(4)} total spend` : ''}${budgetStopped ? ' [stopped at budget cap]' : ''}${quotaStopped ? ' [stopped at provider quota/error limit]' : ''}${refused ? ` [stopped: ${refused}]` : ''}`,
      data: {
        backend, pass, total: items.length, done, skipped, already_done: alreadyDone, declined, failed,
        budget_stopped: budgetStopped, quota_stopped: quotaStopped, spent_usd: spentUsd,
        stopped: halted ? 'owner' : refused ? 'refused' : quotaStopped ? 'limit' : budgetStopped ? 'cap' : null, why: halted ? null : refused ?? lastError,
        used_local_server: !!localServerUrl, errors,
      },
    };
  }

  return { vlm, vlmBatch, cloudStarts, stopCloud };
}
