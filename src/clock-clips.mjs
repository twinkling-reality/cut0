// The clips of a film as a search for clocks that are far off takes them (footage/clock-far.mjs): when each camera wrote that it filmed, what was heard and said
// in each clip, and what the owner said of a camera. It reads all of that, so it is work for a thread (clock-worker.mjs).
import { clockActs, clocksStanding, correctionOf, filesSaid } from './clock-said.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { clipsTimed } from './footage/together.mjs';
import { cachedCorpus } from './speech-search.mjs';
import { heardIn } from './footage/clock-far.mjs';

export function clockClips(store, project) {
  const profiles = projectClipProfiles(store, project, OWNER_READER); const said = new Map(filesSaid(store, project).map((f) => [f.asset, f])); const standing = clocksStanding(store, project); const byHand = new Set([...standing].filter(([, c]) => c.by === 'person').map(([camera]) => camera));
  const words = new Map(); for (const s of cachedCorpus(store, project, OWNER_READER).segments) { if (!words.has(s.asset)) words.set(s.asset, []); words.get(s.asset).push(...s.words.filter((w) => w[3]).map((w) => [w[0], w[3]])); }
  const heard = new Map(); const parsed = (s) => { try { return JSON.parse(s); } catch { return {}; } }; for (const r of store.db.prepare("SELECT asset, name, value FROM observations WHERE project = ? AND asset IS NOT NULL AND name IN ('sound.speech', 'sound.windows') ORDER BY event").all(project)) { if (!heard.has(r.asset)) heard.set(r.asset, {}); heard.get(r.asset)[r.name] = r.value; }
  const soundOf = (id) => { const h = heard.get(id); return h?.['sound.speech'] ? heardIn(parsed(h['sound.speech']).spans, parsed(h['sound.windows'] ?? '{}').windows) : {}; };
  const clips = clipsTimed(store, project, profiles, { asWritten: true }).clips.flatMap((x) => {
    const id = x.file.asset.id; const f = said.get(id); if (!f) return []; const c = f.named && byHand.has(f.cam) ? correctionOf(standing, f) : null;
    return [{ asset: id, files: x.files.map((y) => y.asset.id), cam: x.cam, start: x.start + (c?.add_s ?? 0), raw: x.start, dur: x.dur, day: x.day, env: x.env, zone: x.zone, loose: x.loose, named: f.named && !f.own?.beside, n: f.n, count: f.count, said: words.get(id) ?? x.files.map((y) => words.get(y.asset.id)).find(Boolean) ?? [], music: x.c.sound.top.some((t) => /music|song|singing/i.test(t.label) && t.confidence >= 0.4), ...soundOf(x.files.map((y) => y.asset.id).find((y) => heard.get(y)?.['sound.speech']) ?? id) }];
  });
  const points = new Map([...clockActs(store, project).sets].map(([camera, sets]) => [camera, sets.map((s) => ({ asset: clips.find((c) => c.files.includes(s.clip))?.asset, add: s.add_s }))]));
  return { clips, points, byHand };
}
