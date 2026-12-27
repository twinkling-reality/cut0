// What the camera does in the clips that are asked for: the camera_motion facts of the library's profiles
// (profile-cache.mjs), by the same rules, without making the profile of every clip of the film for it.
import { underHold, overlaps } from '../holds.mjs';
import { clipSignals } from '../shot-signals.mjs';
import { canSeeClass, safeJson } from './common.mjs';
import { deriveCameraMotionFacts } from './derived-vision.mjs';

// The owner's, by the clip's own measurements, which are read again when something new is found in it.
const told = new WeakMap();

// clips.get(id): { facts }, or nothing for a clip that is not in the film or is held back.
export function cameraMoves(store, project, reader) {
  const { db } = store;
  const newest = db.prepare(`SELECT id, event, time, class, in_s, out_s FROM observations WHERE project = ? AND asset = ? AND name = ?
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC LIMIT 1`);
  const valueAt = db.prepare('SELECT value FROM observations WHERE project = ? AND asset = ? AND name = ? AND event = ?');
  const all = new Map();

  function read(id) {
    const hold = store.heldOf(id);
    if (hold === true || !store.inProject(project, id)) return undefined;
    const asset = store.getAsset(id);
    if (!asset || asset.type === 'sequence') return undefined;
    const lasts = Number(asset.duration) || 0;
    const measured = clipSignals(db, project, id);
    const had = reader.owner ? told.get(measured) : null;
    if (had?.lasts === lasts) return had.clip;
    // The profiles go by the newest run and the shots by the newest record: nearly always one and the same.
    const one = (name) => {
      const r = newest.get(project, id, name);
      if (!r || !canSeeClass(reader, project, r.class)) return null;
      const value = measured.events.get(name) === r.event ? measured.values.get(name) : safeJson(valueAt.get(project, id, name, r.event).value);
      if (value === null) return null;
      const about = r.in_s !== null && r.out_s !== null ? { asset: id, in_s: r.in_s, out_s: r.out_s } : null;
      return reader.owner ? { ...r, value } : underHold({ id: r.id, time: r.time, name, about, value }, hold);
    };
    const seen = one('vision.frames');
    const facts = seen ? deriveCameraMotionFacts(seen.value.frames, one('motion.ydif')?.value ?? null, id, lasts, null, null, seen.id, seen.time) : [];
    const clip = { facts: reader.owner || !Array.isArray(hold) ? facts : facts.filter((f) => !overlaps(f.from_s, f.to_s, hold)) };
    if (reader.owner) told.set(measured, { lasts, clip });
    return clip;
  }
  return { get: (id) => { if (!all.has(id)) all.set(id, read(id)); return all.get(id); } };
}
