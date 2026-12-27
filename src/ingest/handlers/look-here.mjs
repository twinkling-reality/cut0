// The model on this Mac writes down what happens in the clips nobody looked at (happenings/by-mac.mjs), where the owner
// turned it on (look.here). One step for a whole film, behind all other work: it goes on for as long as nothing else is to
// be done and the Mac has room, and then waits again with the model let go. Where it goes on is what has no words yet.
import fs from 'node:fs';
import path from 'node:path';
import { createGraphDoor } from '../../door-graph.mjs';
import { LOOK_HERE, lookNext, nextHere } from '../../happenings/by-mac.mjs';
import { readHappenings } from '../../happenings.mjs';
import { jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { Refusal } from '../../refusal.mjs';
import { callLocalQwenVlm, extractUnheldKeyframes, startLocalVlmServer } from '../../vlm.mjs';

export const NO_LOOK_MODEL = 'the model that describes clips is not on this Mac: cut0 doctor says where it goes';
const START_MS = 180000; const MOST_TOKENS = 420;

export function createLookHere(ctx, { stepBack = () => null, start = startLocalVlmServer, call = callLocalQwenVlm, stills = extractUnheldKeyframes } = {}) {
  const { store, dataDir, dirs, log, localFile } = ctx; const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');
  const here = () => fs.existsSync(path.join(modelsDir, 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf')) && fs.existsSync(path.join(modelsDir, 'mmproj-F16.gguf'));
  // What an agent may know is all it is told, and all it writes about: its words are read by every agent.
  const readerOf = () => createGraphDoor({ store }).reader();
  // A clip in part held back is read from the file itself, whose seconds are those that are held.
  const fileFor = (project) => { const seen = new Map(); return (asset) => { const a = store.getAsset(asset); if (!a) return null; const src = localFile(project, asset, seen); if (!src || store.holdOf(asset, src) === true) return null; const small = a.media?.proxy && !a.media.remux && typeof a.media.serve === 'string' && !store.heldOf(asset) && fs.existsSync(a.media.serve) ? a.media.serve : null; return small ?? src; }; };

  // Anything else that could be done goes first, also what is caught up on for footage from before: this takes hours.
  const others = () => !!store.db.prepare("SELECT 1 FROM jobs WHERE status = 'queued' AND waiting = 0 AND kind <> 'look-here' LIMIT 1").get();

  async function lookHere(job) {
    const { project } = job; if (store.settingOf(project, LOOK_HERE) !== true) return { status: 'skipped', note: 'it is turned off' }; if (!here()) return { status: 'skipped', note: NO_LOOK_MODEL };
    const reader = readerOf(); const fileOf = fileFor(project); const skip = new Set(); let server = null; let clips = 0; const of = new Set(); const stopped = () => jobSignalNow()?.aborted || store.settingOf(project, LOOK_HERE) !== true;
    const total = readHappenings(store, project, reader).happenings.reduce((n, h) => n + h.clips.length, 0);
    try {
      while (!stopped()) {
        if (!nextHere(store, project, reader, { skip, open: (a) => !!fileOf(a) })) break;
        const back = await stepBack(job) ?? (others() ? 'first' : null); if (back) return { steppedBack: back === 'memory' ? 'waits until the Mac has more memory free' : 'waits until nothing else is to be done' };
        server ??= await start({ modelsDir, slots: 1, startupTimeoutMs: START_MS, log }); if (!server) throw new Error('the model that describes clips did not start');
        const ask = async ({ frames, prompt }) => (await call({ frames, prompt, modelsDir, localServerUrl: server.url, fallbackToCli: false, maxTokens: MOST_TOKENS })).text;
        let r; try { r = await lookNext(store, project, reader, { fileOf, ask, skip, stop: stopped, stills: ({ file, hold, times }) => stills({ file, hold, timestamps: times, workDir: dirs.work }) }); } catch (e) {
          // A form cut0 does not take is the model's fault, of these clips alone.
          if (!(e instanceof Refusal)) throw e; const next = nextHere(store, project, reader, { skip, open: (a) => !!fileOf(a) }); for (const c of next?.clips ?? []) skip.add(c.asset); log(`look-here ${project}: ${String(e.message).slice(0, 300)}`); continue;
        }
        if (!r) break; clips += r.clips; if (r.clips) of.add(r.happening); partDone(); store.setJobProgress?.(job.id, { done: clips, total, skipped: skip.size, active: 1, note: `the model on this Mac describes the clips: ${clips} of ${total}` });
      }
    } finally { await server?.stop?.(); }
    return { note: `${clips} clips of ${of.size} happenings described by the model on this Mac`, data: { clips, happenings: of.size, not_read: skip.size } };
  }
  const queue = (project) => (here() && store.settingOf(project, LOOK_HERE) === true ? store.enqueueJob({ project, ref: project, kind: 'look-here', later: true }) : null);
  return { lookHere, queue, queueAll: () => store.listProjects().filter((p) => store.settingOf(p.id, LOOK_HERE) === true && here() && nextHere(store, p.id, readerOf()) && queue(p.id)).length };
}
