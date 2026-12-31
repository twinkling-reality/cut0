// How long a clip is and when it was filmed, in short, for an answer that hands out clips: the day and the time as they were
// where it was filmed; UTC behind a time whose place is not known; the day alone where the file says only when it was written.
// What is not known is left out.
import { projectClipProfiles } from './footage-analysis.mjs';

export function clipsWhen(store, project, reader) {
  const { clips } = projectClipProfiles(store, project, reader);
  return (id) => {
    const c = clips.get(id); if (!c || store.heldOf(id) === true) return {};
    const at = c.taken_source === 'container.created' ? null : /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})[^Z]*(Z?)$/.exec(c.taken_time ?? '');
    const taken = at ? `${at[1]} ${at[2]}${at[3] ? ' UTC' : ''}` : c.day ?? null;
    return { ...(c.duration_s > 0 ? { length_s: Math.round(c.duration_s * 10) / 10 } : {}), ...(taken ? { taken } : {}) };
  };
}
