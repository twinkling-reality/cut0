// The thread on which clocks that are far off are looked for (footage/clock-far.mjs). It opens the records beside the cut0 that writes them
// and reads only: what it found is handed over, and that cut0 writes it down. What people say in the clips is compared here, and goes no further.
import { parentPort, workerData } from 'node:worker_threads';
import crypto from 'node:crypto';
import { numberIn } from './camera-name.mjs';
import { clocksStanding, correctionOf, filesSaid, kept } from './clock-said.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { farClocks } from './footage/clock-far.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { clipsTimed } from './footage/together.mjs';
import { cachedCorpus } from './speech-search.mjs';
import { openStore } from './store.mjs';

const FINDER = 1; // moves when what is found does, so that every film is looked at again
const { file, project, was } = workerData;
try {
  const store = openStore(file, { readOnly: true }); const profiles = projectClipProfiles(store, project, OWNER_READER); const said = new Map(filesSaid(store, project).map((f) => [f.asset, f])); const standing = clocksStanding(store, project); const byHand = new Set([...standing].filter(([, c]) => c.by === 'person').map(([camera]) => camera));
  const words = new Map(); for (const s of cachedCorpus(store, project, OWNER_READER).segments) { if (!words.has(s.asset)) words.set(s.asset, []); words.get(s.asset).push(...s.words.filter((w) => w[3]).map((w) => [w[0], w[3]])); }
  const clips = clipsTimed(store, project, profiles, { asWritten: true }).clips.flatMap((x) => {
    const id = x.file.asset.id; const f = said.get(id); if (!f) return []; const c = f.named && byHand.has(f.cam) ? correctionOf(standing, f) : null;
    return [{ asset: id, files: x.files.map((y) => y.asset.id), cam: x.cam, start: x.start + (c?.add_s ?? 0), dur: x.dur, day: x.day, env: x.env, zone: x.zone, loose: x.loose, named: f.named && !f.own?.beside, ...numberIn(f.name), said: words.get(id) ?? x.files.map((y) => words.get(y.asset.id)).find(Boolean) ?? [], music: x.c.sound.top.some((t) => /music|song|singing/i.test(t.label) && t.confidence >= 0.4) }];
  });
  // The same clips as at the last search have the same answer.
  const key = crypto.hash('sha256', JSON.stringify([FINDER, clips.map((c) => [c.asset, c.cam, c.start, c.env?.run ?? null, c.said.length, c.music, c.named])]), 'hex');
  parentPort.postMessage(key === was ? { key, same: true } : { key, cameras: farClocks(clips, { done: byHand }).map((c) => ({ camera: c.camera, clips: c.clips, settings: c.settings.map(kept), ...(c.maybe ? { maybe: kept(c.maybe) } : {}) })) });
} catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
