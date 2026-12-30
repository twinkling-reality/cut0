// Progressive VLM handlers (single clip and parallel batch) with auto-managed loopback llama-server
// lifecycle for local Qwen3-VL-8B batches and live non-chain progress streaming.
import fs from 'node:fs';
import path from 'node:path';
import { checkInput, jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { OTHER_PROVIDER, analyseAssetVlm, startLocalVlmServer } from '../../vlm.mjs';
import { stillsSpentUsd } from '../../stills-sent.mjs';
import { HELD } from '../common.mjs';

const REFUSED_BEFORE = 'No still was sent: a moment ago the agent program was found not to be served by Anthropic';

export function createVlmHandlers(ctx, { isStopping = () => false } = {}) {
  const { store, dataDir, dirs, log, sourceFile, localFile } = ctx;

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
    const asset = store.getAsset(job.ref);
    if (!asset || asset.type !== 'video') return { status: 'skipped', note: 'not a video asset' };
    const hold = store.heldOf(asset.id);
    if (hold === true) return HELD;
    const { src, file } = vlmInputFile(job.project, asset);
    if (store.holdOf(asset.id, src) === true) return HELD;
    if (file === src) await checkInput(src, 'video');
    const r = await analyseAssetVlm({
      store,
      project: job.project,
      assetId: asset.id,
      file,
      backend,
      pass: d.pass === 'moment' ? 'moment' : 'clip',
      momentRange: Array.isArray(d.moment_range) ? d.moment_range : null,
      capUsd: d.cap_usd ?? null,
      maxFrames: d.max_frames ?? null,
      workDir: dirs.work,
      modelsDir: path.join(dataDir, 'models', 'qwen3-vl-8b'),
      localServerUrl: typeof d.local_server_url === 'string' && d.local_server_url ? d.local_server_url : null,
      force: d.force === true,
      agent: ctx.agent ?? null,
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
    let refused = null; // why the stills may not go to the program: said once, and no other clip is tried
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

    const worker = async () => {
      while (!isStopping() && !jobSignalNow()?.aborted && !budgetStopped && !quotaStopped && !refused) {
        const idx = cursor++;
        if (idx >= items.length) break;
        const item = items[idx];
        const aid = idOf(item);
        if (idx >= firsts && firstsLeft > 0) await firstsDone;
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
              const r = ctx.carry?.('vlm', job.project, asset.id, { backend, pass, force, moment_range: momentRange }) ? { status: 'done' } : await analyseAssetVlm({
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
              });
              if (r.status === 'done') { done++; consecutiveFailures = 0; }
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
          if (e?.why === OTHER_PROVIDER) refused = e.message;
          failed++;
          consecutiveFailures++;
          const rawMsg = String(e?.message || e);
          const msg = `${aid}: ${rawMsg.split('\n')[0].slice(0, 160)}`;
          if (errors.length < 25) errors.push(msg);
          log(`vlm-batch ${backend}/${pass} ${msg}`);
          if (/weekly limit|usage limit|credit balance|quota exceeded/i.test(rawMsg) || consecutiveFailures >= 10) {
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
    };

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker().finally(letCopiesGo)));
    } finally {
      if (managedServer) await managedServer.stop().catch(() => {});
    }
    emitProgress(true);

    const spentUsd = backend === 'cloud' ? stillsSpentUsd(store, job.project) : 0;
    return {
      note: `${backend} ${pass} VLM batch: ${done} done, ${skipped} skipped (${alreadyDone} already done${declined ? `, ${declined} declined` : ''}), ${failed} failed${backend === 'cloud' ? `, $${spentUsd.toFixed(4)} total spend` : ''}${budgetStopped ? ' [stopped at budget cap]' : ''}${quotaStopped ? ' [stopped at provider quota/error limit]' : ''}${refused ? ` [stopped: ${refused}]` : ''}`,
      data: {
        backend, pass, total: items.length, done, skipped, already_done: alreadyDone, declined, failed,
        budget_stopped: budgetStopped, quota_stopped: quotaStopped, spent_usd: spentUsd,
        used_local_server: !!localServerUrl, errors,
      },
    };
  }

  return { vlm, vlmBatch };
}
