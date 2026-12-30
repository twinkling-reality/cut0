// The model on this Mac looks at the stretches of the clips in which something happens, four pictures a second with the words
// beside them, and writes down what turns there (moments-read.mjs). One step for a whole film, behind all other work and only when
// somebody asked for it (reanalyseLayer 'moments'): it takes about as long as the footage. After each clip it lets go what goes
// first and waits again; where it goes on is what was not seen yet, so it can be stopped at any time and nothing is looked at twice.
// A few clips asked for by name go before what is made up for old clips: somebody waits for them, and they are done in minutes.
import fs from 'node:fs';
import path from 'node:path';
import { jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { callLocalQwenVlm, extractUnheldKeyframes, startLocalVlmServer } from '../../vlm.mjs';
import { leftMoving, lookMoving } from '../../moments-read.mjs';
import { LATER_TIER } from '../../store-schema.mjs';
import { NO_LOOK_MODEL } from '../common.mjs';

const START_MS = 180000; const FEW = 100; const MOST_TOKENS = 500;
const n = (k, what) => `${k} ${what}${k === 1 ? '' : 's'}`;

export function createMoments(ctx, { stepBack = () => null, start = startLocalVlmServer, call = callLocalQwenVlm, stills = extractUnheldKeyframes } = {}) {
  const { store, dataDir, dirs, log, localFile } = ctx; const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');
  const here = () => fs.existsSync(path.join(modelsDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf')) && fs.existsSync(path.join(modelsDir, 'mmproj-F16.gguf'));
  // The small copy, but of a clip held in part the file itself, whose seconds are those that are held.
  const fileFor = (project) => { const seen = new Map(); return (id) => { const a = store.getAsset(id); const src = a && localFile(project, id, seen); if (!src || store.holdOf(id, src) === true) return null; const small = a.media?.proxy && !a.media.remux && typeof a.media.serve === 'string' && !store.heldOf(id) && fs.existsSync(a.media.serve) ? a.media.serve : null; return small ?? src; }; };
  const waits = store.db.prepare("SELECT 1 FROM jobs WHERE status = 'queued' AND waiting = 0 AND kind NOT IN ('look-here', 'moments') AND tier < ? LIMIT 1"); const others = (few) => !!waits.get(few ? LATER_TIER : LATER_TIER + 1);

  async function moments(job) {
    const { project } = job; if (!here()) return { status: 'skipped', note: NO_LOOK_MODEL };
    const stopped = () => !!jobSignalNow()?.aborted || isStopped(job.id); const fileOf = fileFor(project); const assets = job.data?.assets ?? null;
    const list = await leftMoving(store, project, { assets, stop: stopped }); const total = list.reduce((k, x) => k + x.places, 0);
    let server = null; let done = 0; let [clips, found, away, silent] = [0, 0, 0, 0]; const t0 = Date.now(); let seconds = 0;
    const say = (inClip = 0) => store.setJobProgress?.(job.id, { done: done + inClip, total, active: 1, eta_s: done + inClip > 2 ? Math.round(((Date.now() - t0) / 1000 / (done + inClip)) * (total - done - inClip)) : null, note: `Moments: ${n(clips, 'clip')} of ${list.length} looked at in motion, ${n(found, 'moment')}` });
    try {
      for (const x of list) {
        if (stopped()) break;
        const back = await stepBack(job) ?? (others(job.data?.few === true) ? 'first' : null); if (back) return { steppedBack: back === 'memory' ? 'waits until the Mac has more memory free' : 'waits until nothing else is to be done' };
        const file = fileOf(x.asset); if (!file) { away += 1; done += x.places; continue; }
        server ??= await start({ modelsDir, slots: 1, startupTimeoutMs: START_MS, log }); if (!server) throw new Error('the model that describes clips did not start');
        const ask = async ({ frames, prompt }) => (await call({ frames, prompt, modelsDir, localServerUrl: server.url, fallbackToCli: false, maxTokens: MOST_TOKENS, numbered: true })).text;
        const r = await lookMoving(store, project, x.asset, { file, ask, stop: stopped, onPlace: say, stills: ({ file: f, hold, times, px }) => stills({ file: f, hold, timestamps: times, maxPx: px, close: 60, workDir: dirs.work }) });
        done += x.places; if (r.run) { clips += 1; found += r.moments; seconds += r.seconds; silent += r.no_answer; partDone(); } say();
      }
    } finally { await server?.stop?.(); }
    return { note: `${n(clips, 'clip')} looked at in motion, ${n(found, 'moment')} found${away ? `; the files of ${n(away, 'clip')} are not here` : ''}${silent ? `; of ${n(silent, 'stretch').replace('stretchs', 'stretches')} the model said nothing` : ''}`, data: { clips, moments: found, seconds: Math.round(seconds), not_here: away, no_answer: silent } };
  }
  // assets: only these, or null for all that is left. What is asked while it waits or runs is done after it.
  const queue = (project, assets = null) => (here() ? store.enqueueJob({ project, ref: assets ? `${project} ${[...assets].sort().join(' ').slice(0, 400)}` : project, kind: 'moments', data: assets ? { assets, ...(assets.length <= FEW ? { few: true } : {}) } : {}, later: true }) : null);
  // Ends it, whether it waits or runs: the clip it is at is written down as far as it was seen.
  const isStopped = (id) => store.db.prepare("SELECT json_extract(data, '$.stopped') AS by FROM main.jobs WHERE id = ?").get(id)?.by === 'asked';
  function stop(project) {
    const jobs = store.listJobs({ project }).filter((j) => j.kind === 'moments' && ['queued', 'running'].includes(j.status));
    for (const { id, status } of jobs) {
      if (status === 'queued') store.finishJob(id, 'skipped', { note: 'stopped before it began' });
      else store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.stopped', 'asked') WHERE id = ?").run(id);
    }
    return jobs.length;
  }
  return { moments, queue, here, stop };
}
