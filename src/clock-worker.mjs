// The thread on which clocks that are far off are looked for (footage/clock-far.mjs). It opens the records beside the cut0 that writes them
// and reads only: what it found is handed over, and that cut0 writes it down. What people say in the clips is compared here, and goes no further.
import { parentPort, workerData } from 'node:worker_threads';
import crypto from 'node:crypto';
import { clockClips } from './clock-clips.mjs';
import { kept } from './clock-said.mjs';
import { farClocks } from './footage/clock-far.mjs';
import { openStore } from './store.mjs';

const FINDER = 2; // moves when what is found does, so that every film is looked at again
const { file, project, was } = workerData;
try {
  const { clips, points, byHand } = clockClips(openStore(file, { readOnly: true }), project);
  // The same clips as at the last search have the same answer.
  const key = crypto.hash('sha256', JSON.stringify([FINDER, clips.map((c) => [c.asset, c.cam, c.start, c.env?.run ?? null, c.said.length, c.music, c.talk?.length ?? null, c.tuned ?? null, c.named]), [...points]]), 'hex');
  parentPort.postMessage(key === was ? { key, same: true } : { key, cameras: farClocks(clips, { done: byHand, said: points }).map((c) => ({ camera: c.camera, clips: c.clips, settings: c.settings.map((s) => kept(s)), ...(c.maybe ? { maybe: kept(c.maybe) } : {}) })) });
} catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
