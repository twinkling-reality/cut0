// How long a clip is and when it was filmed, in short, for an answer that hands out clips: the day and the time as they were
// where it was filmed; UTC behind a time whose place is not known; the day alone where the file says only when it was written.
// What is not known is left out. The same day and time as in the footage (footage/profile-cache.mjs), from the clip's own rows alone:
// everything known of every clip of a film takes seconds to put together, and the day of one is asked of it in every answer.
import { zonesOf } from './footage/zones.mjs';

export function clipsWhen(store, project, reader) {
  const said = new Map();
  for (const r of store.db.prepare("SELECT asset, class, json_extract(value, '$.time') AS time, json_extract(value, '$.day') AS day FROM observations WHERE project = ? AND name = 'meta.taken' AND asset IS NOT NULL ORDER BY event").all(project)) if (reader.owner || reader.seen(project, r.class)) said.set(r.asset, r);
  const home = zonesOf([...said.values()].map((r) => r.time).filter(Boolean));
  return (id) => {
    const a = store.inProject(project, id) ? store.getAsset(id) : null; if (!a || store.heldOf(id) === true) return {};
    const s = said.get(id); const own = s?.time ?? (s?.day ? null : a.taken) ?? null; const time = own ? home(own) ?? own : null;
    const at = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})[^Z]*(Z?)$/.exec(time ?? '');
    const taken = at ? `${at[1]} ${at[2]}${at[3] ? ' UTC' : ''}` : s?.day ?? /^\d{4}-\d{2}-\d{2}/.exec(time ?? a.created ?? '')?.[0] ?? null;
    return { ...(a.duration > 0 ? { length_s: Math.round(a.duration * 10) / 10 } : {}), ...(taken ? { taken } : {}) };
  };
}
