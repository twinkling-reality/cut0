// The clips of a film held beside each other by what was measured of them, for the links between them (link-marks.mjs): one step for
// a whole film, and only once somebody asked for the links. It takes half a minute of one core for 3,500 clips, so it waits in the line of
// new footage and not behind all that is caught up on, which can be hours of faces. It goes clip by clip and lets go of its place where it has
// to. Where it goes on is what has no marks yet, so nothing is compared twice.
//
// And what the words of two moments do not say, asked of the model on this Mac (link-words.mjs), where the owner lets it describe clips: the
// best hundred pairs in the same line, which is a minute or two, and the others when nothing else is to be done.
import fs from 'node:fs';
import path from 'node:path';
import { jobSignalNow } from '../../media.mjs';
import { partDone } from '../../heavy/job.mjs';
import { createGraphDoor } from '../../door-graph.mjs';
import { LOOK_HERE } from '../../happenings/by-mac.mjs';
import { writeMarks } from '../../link-marks.mjs';
import { judgeSome, leftToJudge } from '../../link-words.mjs';
import { lastSet, leftIn, onThread, outdate, setSoon } from '../../links-kept.mjs';
import { callLocalQwenVlm, startLocalVlmServer } from '../../vlm.mjs';
import { LATER_TIER } from '../../store-schema.mjs';
import { NO_LOOK_MODEL } from '../common.mjs';

const START_MS = 180000; const MOST_TOKENS = 120; const FIRST_PAIRS = 100;
const LATER = { memory: 'waits until the Mac has more memory free', other: 'waits until nothing else is to be done' };
export function createLinks(ctx, { stepBack = () => null, start = startLocalVlmServer, call = callLocalQwenVlm } = {}) {
  const { store, dataDir, log } = ctx; const modelsDir = path.join(dataDir, 'models', 'qwen3-vl-8b');
  const here = () => ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf'].every((x) => fs.existsSync(path.join(modelsDir, x))); const mayAsk = (project) => here() && store.settingOf(project, LOOK_HERE) === true;
  // What an agent may know is all the model is told.
  const readerOf = () => createGraphDoor({ store }).reader();
  // On a thread of its own, which hands over each part: it is written down here, and there is where it lets go of its place.
  async function links(job) {
    const { project } = job; let back = await stepBack(job); if (back) return { steppedBack: LATER[back] ?? LATER.other }; const done = { clips: 0, compared: 0, of: null };
    try {
      const r = await onThread(store, { do: 'marks', project }, { signal: jobSignalNow() ?? null, take: async ({ clips, compared, left, of, ...part }) => {
        writeMarks(store, project, part); Object.assign(done, { clips, compared, of }); partDone(); store.setJobProgress?.(job.id, { done: of - left, total: of, active: 1, note: `Links: ${of - left} of ${of} clips compared` }); if (left) back = await stepBack(job); return !back;
      } }); if (!r.stopped) Object.assign(done, r);
    } finally { outdate(store, project); }
    if (back) return { steppedBack: LATER[back] ?? LATER.other };
    return { note: done.clips ? `${done.clips} of ${done.of} clips compared with the others` : 'every clip was compared already', data: { clips: done.clips, compared: done.compared } };
  }
  // Of the pairs to ask about, those that are left, the best first, and how many were asked about.
  const pairsOf = (project, reader) => { const maybe = lastSet(store, project, reader)?.maybe() ?? []; const left = leftToJudge(store, project, reader, maybe); return { left, had: maybe.length - left.length }; };
  async function linkWords(job) {
    const { project } = job; if (!here()) return { status: 'skipped', note: NO_LOOK_MODEL }; const reader = readerOf(); if (!(await setSoon(store, project, reader))) return { note: 'the links are not put together yet', data: { asked: 0, yes: 0 } };
    const left = () => pairsOf(project, reader).left; const early = (job.tier ?? LATER_TIER) < LATER_TIER; const enough = () => early && pairsOf(project, reader).had >= FIRST_PAIRS; const total = early ? Math.min(left().length, FIRST_PAIRS) : left().length; let server = null; let asked = 0; let yes = 0; const stopped = () => !!jobSignalNow()?.aborted || !mayAsk(project);
    try {
      while (!stopped()) {
        const back = await stepBack(job); if (back) return { steppedBack: LATER[back] ?? LATER.other }; const maybe = left(); if (!maybe.length || enough()) break;
        server ??= await start({ modelsDir, slots: 1, startupTimeoutMs: START_MS, log }); if (!server) throw new Error('the model that describes clips did not start');
        const r = await judgeSome(store, project, reader, { most: 1, maybe, anew: false, stop: stopped, ask: async ({ prompt }) => (await call({ frames: [], prompt, modelsDir, localServerUrl: server.url, fallbackToCli: false, maxTokens: MOST_TOKENS })).text }); if (!r.asked) break;
        asked += r.asked; yes += r.yes; partDone(); store.setJobProgress?.(job.id, { done: asked, total, active: 1, note: `Links: ${asked} of ${total} pairs asked about` });
      }
    // Once for all of them: a set takes a core for some seconds.
    } finally { if (asked) outdate(store, project); await server?.stop?.(); }
    return { note: `the model on this Mac was asked about ${asked} pairs of moments, and joined ${yes}`, data: { asked, yes } };
  }
  // Asked for by a read, and again when a set is there that says what is left to do. What of it is not known is not queued.
  const wanted = new Set();
  function queue(project) {
    wanted.add(project); const left = leftIn(store, project); if (!left) return []; const add = (kind, later = false) => store.enqueueJob({ project, ref: project, kind, later }); const pairs = mayAsk(project) ? pairsOf(project, readerOf()) : null;
    return [...(left.left || left.gone ? [add('links')] : []), ...(pairs?.left.length ? [add('link-words', pairs.had >= FIRST_PAIRS)] : [])];
  }
  return { links, linkWords, queue, made: (project) => (wanted.has(project) ? queue(project) : []) };
}
