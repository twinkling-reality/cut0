// The clips of a film held beside each other by what was measured of them, for the links between them (link-marks.mjs): one step for
// a whole film, when nothing else is to be done, and only once somebody asked for the links. It goes clip by clip and lets go of its
// place when something else waits. Where it goes on is what has no marks yet, so nothing is compared twice.
//
// And what the words of two moments do not say, asked of the model on this Mac (link-words.mjs), where the owner lets it describe clips.
import fs from 'node:fs';
import path from 'node:path';
import { compareInTurns } from '../../copies.mjs';
import { jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { createGraphDoor } from '../../door-graph.mjs';
import { LOOK_HERE } from '../../happenings/by-mac.mjs';
import { leftToMark, markSome } from '../../link-marks.mjs';
import { judgeSome, leftToJudge } from '../../link-words.mjs';
import { callLocalQwenVlm, startLocalVlmServer } from '../../vlm.mjs';
import { NO_LOOK_MODEL } from '../common.mjs';

const TURN = 20; const START_MS = 180000; const MOST_TOKENS = 120;
const LATER = { memory: 'waits until the Mac has more memory free', other: 'waits until nothing else is to be done' };
export function createLinks(ctx, { stepBack = () => null, start = startLocalVlmServer, call = callLocalQwenVlm } = {}) {
  const { store, dataDir, log } = ctx; const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');
  const here = () => ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf'].every((x) => fs.existsSync(path.join(modelsDir, x))); const mayAsk = (project) => here() && store.settingOf(project, LOOK_HERE) === true;
  // What an agent may know is all the model is told.
  const readerOf = () => createGraphDoor({ store }).reader();
  async function links(job) {
    const { project } = job; await compareInTurns(store, project); const { of } = leftToMark(store, project); let clips = 0; let compared = 0; const stopped = () => !!jobSignalNow()?.aborted;
    for (;;) {
      if (stopped()) break; const back = await stepBack(job); if (back) return { steppedBack: LATER[back] ?? LATER.other };
      let n = 0; const r = await markSome(store, project, { stop: () => stopped() || n++ >= TURN }); clips += r.clips; compared += r.compared; if (!r.clips) break;
      partDone(); store.setJobProgress?.(job.id, { done: r.of - r.left, total: r.of, active: 1, note: `Links: ${r.of - r.left} of ${r.of} clips compared` }); if (!r.left) break;
    }
    return { note: clips ? `${clips} of ${of} clips compared with the others` : 'every clip was compared already', data: { clips, compared } };
  }
  async function linkWords(job) {
    const { project } = job; if (!here()) return { status: 'skipped', note: NO_LOOK_MODEL }; const reader = readerOf(); const total = leftToJudge(store, project, reader).length; let server = null; let asked = 0; let yes = 0; const stopped = () => !!jobSignalNow()?.aborted || !mayAsk(project);
    try {
      while (!stopped()) {
        const back = await stepBack(job); if (back) return { steppedBack: LATER[back] ?? LATER.other }; if (!leftToJudge(store, project, reader).length) break;
        server ??= await start({ modelsDir, slots: 1, startupTimeoutMs: START_MS, log }); if (!server) throw new Error('the model that describes clips did not start');
        const r = await judgeSome(store, project, reader, { most: 1, stop: stopped, ask: async ({ prompt }) => (await call({ frames: [], prompt, modelsDir, localServerUrl: server.url, fallbackToCli: false, maxTokens: MOST_TOKENS })).text }); if (!r.asked) break;
        asked += r.asked; yes += r.yes; partDone(); store.setJobProgress?.(job.id, { done: asked, total, active: 1, note: `Links: ${asked} of ${total} pairs asked about` });
      }
    } finally { await server?.stop?.(); }
    return { note: `the model on this Mac was asked about ${asked} pairs of moments, and joined ${yes}`, data: { asked, yes } };
  }
  function queue(project) {
    const { left, gone } = leftToMark(store, project); const add = (kind) => store.enqueueJob({ project, ref: project, kind, later: true });
    return [...(left || gone ? [add('links')] : []), ...(mayAsk(project) && leftToJudge(store, project, readerOf()).length ? [add('link-words')] : [])];
  }
  return { links, linkWords, queue };
}
